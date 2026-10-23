# Safe Parallel Change Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove that two OpenCode-shaped lanes can coordinate concurrent work in one CodeHaven session through typed intent, resource leases, waiting/wakeup, handoffs, and interruption recovery without moving source or exposing private agent context.

**Architecture:** Add strict coordination DTOs to the existing contracts leaf, then build a pure in-process coordination domain that owns overlap arbitration, ordered replay, handoffs, and pause/checkpoint transitions. Add a pure desktop-extension presentation model for lane/resource states and recovery overlays, and finish with a deterministic two-lane integration simulation. Git, API, database, realtime, and real OpenCode execution remain outside this slice; Git operations are modeled as claimable resources only.

**Tech Stack:** TypeScript 6.0.3, Node.js built-in test runner, zod 4.6.7, pnpm workspaces, Biome 2.5.15, ESM/nodenext.

**Spec:** `docs/superpowers/specs/2026-10-20-safe-parallel-change-design.md`

## Global Constraints

- Preserve the upstream editor core; coordination behavior belongs in the platform contracts, pure domain, local bridge boundary, and extension shell.
- The first slice is coordination-only: do not implement snapshot/fetch/apply/three-way merge or move source between lanes.
- Use deterministic OpenCode-shaped fake clients in CI; do not require a real OpenCode installation or provider credentials.
- Durability means replayable in-process state and ordered events for this slice; do not add API, PostgreSQL, or realtime infrastructure.
- Fixtures use pre-authorized owner, editor, replacement-agent, and human principals; full membership, role enforcement, and revocation remain CP2.
- Intent, lease, handoff, and checkpoint-transition enforcement belongs to the coordination engine. The local bridge continues to own local process approval and workspace safety.
- Model files/directories, the shared contract seam, checks/processes/ports, dependency/config resources, Git operation claims, and agent interruption.
- Repository source, prompts, transcripts, shell output, environment values, provider credentials, and invite tokens never enter coordination events or logs.
- Logs and event payloads carry IDs, canonical resource keys, bounded summaries, hashes, states, timestamps, test result codes, and counts only.
- Contracts are strict and runtime-validated; unknown keys, unknown versions, invalid resource keys, illegal states, and oversized summaries fail closed.
- Every dependency version remains exact; no new runtime dependency is added to `packages/contracts`.
- Source is ESM with `nodenext`; all relative imports use explicit `.ts` extensions.
- Tests use `node --test`; do not add a test framework.
- Biome is the only formatter/linter; `vscode/` remains outside workspace scans and builds.
- `pnpm` is not on PATH; invoke it as `node /home/stanley/.local/share/mise/installs/pnpm/11.25.0/dist/pnpm.mjs <cmd>` (pnpm 12.14.0).
- Implementation changes stay uncommitted until the user authorizes a commit or push. The per-task commit steps below are checkpoints, not instructions to run unprompted.

## Review Focus

1. **Conflicting file and directory claims:** a file write must conflict with a containing directory write, while shared reads may coexist; add overlap tests in Task 2.
2. **Duplicate and reordered events:** replay must deduplicate by event ID and preserve monotonic sequence behavior; add engine tests in Task 2 and integration assertions in Task 4.
3. **Paused ownership blocking progress:** interruption must produce an incomplete paused checkpoint, wake no unrelated resource, and allow explicit transfer/acceptance; add recovery tests in Tasks 2–4.
4. **Private context leakage:** handoffs and recovery prompts may include bounded paths/hashes/check results but never prompt text, transcript text, shell output, credentials, or source contents; add schema and integration assertions in Tasks 1 and 4.
5. **Self-acceptance without evidence:** checkpoint acceptance must require an actor, decision, inspected checkpoint, and check evidence; add state-transition tests in Task 2 and presentation tests in Task 3.

## File Structure

| File | Responsibility |
|---|---|
| `packages/contracts/src/coordination.ts` | Versioned resource, intent, lease, handoff, checkpoint, and coordination-event schemas/types. |
| `packages/contracts/src/index.ts` | Public exports for coordination schemas/types. |
| `packages/contracts/test/coordination.test.ts` | Strict contract, key/path, cap, version, and privacy-shape tests. |
| `packages/collaboration-domain/package.json` | New pure domain workspace package depending only on contracts. |
| `packages/collaboration-domain/tsconfig.json` | Composite TypeScript configuration for the domain package. |
| `packages/collaboration-domain/src/resource-overlap.ts` | Canonical resource keys and operation compatibility/overlap rules. |
| `packages/collaboration-domain/src/engine.ts` | In-process coordination state machine, claims, handoffs, checkpoints, and replay. |
| `packages/collaboration-domain/src/index.ts` | Domain public exports. |
| `packages/collaboration-domain/test/resource-overlap.test.ts` | File/directory and operation compatibility tests. |
| `packages/collaboration-domain/test/engine.test.ts` | Intent, lease, waiting, release, handoff, pause, acceptance, and replay tests. |
| `apps/desktop-extension/src/coordination/model.ts` | Pure editor-facing lane/resource/overlay/recovery presentation model. |
| `apps/desktop-extension/test/coordination-model.test.ts` | Presentation state and recovery prompt tests without `vscode` imports. |
| `apps/desktop-extension/package.json` | Extension workspace package; gains the collaboration-domain dependency. |
| `apps/desktop-extension/tsconfig.json` | Extension composite config; gains the collaboration-domain project reference. |
| `tests/integration/package.json` | Add the collaboration-domain workspace dependency. |
| `tests/integration/coordination/two-lane.test.ts` | Deterministic Alex/Priya OpenCode-shaped fake-client scenario. |
| `ralph/prd.json` | Ralph-sized user stories mirroring this plan for bounded autonomous iteration. |

---

### Task 1: Add strict coordination contracts

**Files:**
- Create: `packages/contracts/src/coordination.ts`
- Modify: `packages/contracts/src/index.ts`
- Test: `packages/contracts/test/coordination.test.ts`

**Interfaces:**
- Consumes: existing branded IDs and `repoRelativePathSchema` from `packages/contracts/src/ids.ts`; existing `isoTimestampSchema` and provider IDs.
- Produces: `coordinationResourceSchema`, `coordinationIntentSchema`, `coordinationClaimSchema`, `coordinationHandoffSchema`, `coordinationCheckpointSchema`, `coordinationDecisionSchema`, `coordinationEventSchema`, and their inferred types.

Use `COORDINATION_SCHEMA_VERSION = 1`, strict objects, bounded strings/arrays, and the existing canonical lowercase UUIDs. Add branded `IntentId`, `ClaimId`, `HandoffId`, and `CheckpointId` schemas alongside the existing IDs. Define these exact value sets:

- Resource kinds: `file`, `directory`, `symbol`, `check`, `process`, `port`, `dependency`, `config`, `git`, `memory`.
- Operations: `read`, `write`, `execute`, `publish`, `review`.
- Claim modes: `shared`, `exclusive`, `approval`.
- Lane states: `active`, `waiting`, `paused`, `released`, `completed`.
- Claim states: `requested`, `granted`, `waiting`, `released`, `paused`, `transferred`.
- Check results: `passed`, `failed`, `skipped`.
- Checkpoint decisions: `accepted`, `rejected`, `transferred`, `unresolved`.
- Coordination event types: `intent.published`, `claim.requested`, `claim.granted`, `claim.waiting`, `claim.approved`, `claim.paused`, `claim.released`, `claim.transferred`, `claim.replacement-granted`, `handoff.published`, `lane.paused`, `checkpoint.decided`.

Represent resource keys through one canonical parser/schema: `file:<repo-relative-path>`
and `directory:<repo-relative-path>` use the repository-relative path validator;
other kinds use a validated opaque key after the kind prefix. Handoffs,
checkpoints, decision evidence, and event payloads all carry these canonical
keys, and raw path or unprefixed keys are rejected. Handoffs may contain only bounded summaries, resource keys,
content hashes, check names/results, decisions, and unresolved concerns; they
must not have fields for prompts, transcripts, shell output, credentials, or
source contents.

The contract field shapes are fixed for this slice:

- `CoordinationResource`: `{kind, key, operation, mode}`.
- `CoordinationIntent`: `{schemaVersion, intentId, workspaceId, sessionId,
  laneId, actorId, providerId, goal, resources, expectedChecks, createdAt}`;
  `goal` is an explicitly shared bounded summary, never a raw private prompt.
- `CoordinationClaim`: `{schemaVersion, claimId, intentId, workspaceId,
  sessionId, laneId, actorId, resource, state, requestedAt, updatedAt}`.
- `CoordinationHandoff`: `{schemaVersion, handoffId, workspaceId, sessionId,
  laneId, actorId, claimIds, resourceKeys, decisionCodes, checks,
  unresolvedCodes, createdAt}`; each check is `{checkId, result}`. `claimIds`
  binds a handoff to the exact claims it describes so a reused timestamp cannot
  authorize release of a later claim.
- `CoordinationCheckpoint`: `{schemaVersion, checkpointId, workspaceId,
  sessionId, laneId, resourceKeys, state, reasonCode, recoveryInstruction,
  anchor, createdAt, decision}`; `anchor` is an optional repository-relative
  path plus positive line number, and `decision` is absent until decided.
- `CoordinationDecision`: `{actorId, checkpointId, decision, inspectedKeys,
  checks, replacementLaneId?, decidedAt}`.
- `CoordinationEvent`: `{eventId, schemaVersion, workspaceId, sessionId,
  sequence, type, actorId, occurredAt, payload}` with a strict payload union
  for the claim, handoff, pause, checkpoint, approval, and replacement event
  types above.

- [ ] **Step 1: Write failing contract tests**

Add tests that assert:

- every allowed enum value parses and an unknown value fails;
- unknown object keys and `schemaVersion: 2` fail;
- file/directory resource keys reject absolute paths, traversal, backslashes,
  empty segments, and NUL/control characters;
- oversized summaries, too many resources, and too many checks fail;
- a valid intent, claim, handoff, checkpoint, decision, and event parse;
- a handoff/recovery-shaped payload with `prompt`, `transcript`, `stdout`,
  `credential`, or `source` keys fails rather than being silently accepted.

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `node --test packages/contracts/test/coordination.test.ts`

Expected: FAIL because the coordination schemas and exports do not exist.

- [ ] **Step 3: Implement the schemas and public exports**

Implement the schemas in `coordination.ts`, export them and their inferred
types from `index.ts`, and keep the contracts package dependent only on zod.

- [ ] **Step 4: Run focused checks**

Run: `node --test packages/contracts/test/coordination.test.ts`

Expected: PASS with all boundary/privacy tests green.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts/src/coordination.ts packages/contracts/src/index.ts packages/contracts/test/coordination.test.ts
git commit -m "feat: add coordination contracts"
```

### Task 2: Build the replayable coordination engine

**Files:**
- Create: `packages/collaboration-domain/package.json`
- Create: `packages/collaboration-domain/tsconfig.json`
- Create: `packages/collaboration-domain/src/resource-overlap.ts`
- Create: `packages/collaboration-domain/src/engine.ts`
- Create: `packages/collaboration-domain/src/index.ts`
- Modify: `tsconfig.json`
- Test: `packages/collaboration-domain/test/resource-overlap.test.ts`
- Test: `packages/collaboration-domain/test/engine.test.ts`

**Interfaces:**
- Consumes: Task 1 coordination schemas/types; pre-authorized lane IDs supplied by fixtures.
- Produces: `createCoordinationEngine(options)`, `CoordinationEngine`, `CoordinationSnapshot`, `ResourceRequest`, `ClaimDecision`, `HandoffInput`, `PauseInput`, `CheckpointDecisionInput`, `CoordinationResult`, and the record types returned by each method.

Implement a pure in-process engine with these methods:

```ts
export interface CoordinationEngine {
  publishIntent(input: IntentInput): CoordinationResult<IntentRecord>;
  requestResources(input: ResourceRequest): CoordinationResult<ClaimDecision>;
  releaseClaim(claimId: ClaimId, laneId: LaneId): CoordinationResult<ClaimRecord>;
  approveClaim(
    claimId: ClaimId,
    laneId: LaneId,
    approverId: UserId,
  ): CoordinationResult<ClaimRecord>;
  publishHandoff(input: HandoffInput): CoordinationResult<HandoffRecord>;
  pauseLane(input: PauseInput): CoordinationResult<CheckpointRecord>;
  decideCheckpoint(input: CheckpointDecisionInput): CoordinationResult<CheckpointRecord>;
  applyEvents(events: readonly CoordinationEvent[]): CoordinationResult<CoordinationSnapshot>;
  snapshot(): CoordinationSnapshot;
  eventsAfter(sequence: number): readonly CoordinationEvent[];
}

export interface CoordinationEngineOptions {
  workspaceId: WorkspaceId;
  sessionId: SessionId;
  now: () => string;
  nextId: () => string;
}

export const createCoordinationEngine: (
  options: CoordinationEngineOptions,
) => CoordinationEngine;

export type CoordinationResult<T> =
  | { status: "ok"; value: T; events: readonly CoordinationEvent[] }
  | { status: "rejected" | "conflict" | "waiting"; code: string; events: readonly CoordinationEvent[] };
```

`IntentInput` is `Omit<CoordinationIntent, "intentId" | "createdAt">`;
`ResourceRequest` is `{intentId, actorId, laneId, resources}`;
`HandoffInput` is `Omit<CoordinationHandoff, "handoffId" | "createdAt">`;
`PauseInput` is `{actorId, laneId, reasonCode, resourceKeys, anchor?}`; and
`CheckpointDecisionInput` is `CoordinationDecision`. `CoordinationSnapshot`
contains current lane states, active/waiting claims, handoffs, checkpoints, and
the last event sequence. `ClaimDecision` contains the requested claim records
and a status of `granted`, `waiting`, or `rejected`.

The implementation must use injected deterministic `now()` and ID/event
sequence functions. Fixture principals are pre-authorized for this slice; the
engine still validates actor syntax and enforces lane ownership where the
command includes a lane owner. A request can be granted only after the lane has a current
intent covering the requested resource and operation. Shared reads coexist;
any write/execute/publish on the same canonical file/directory overlap waits
behind an active conflicting claim. Directory claims overlap descendants;
non-path resources overlap only on exact canonical keys. Approval-mode claims
enter `waiting` until an explicit decision. Waiting requests are ordered by
request sequence and are reconsidered when a conflicting claim releases.

The engine owns one active exclusive owner per overlapping resource, emits a
strictly increasing event sequence, stores events for the process lifetime,
and exposes an ordered apply/replay boundary. Duplicate event IDs are
deduplicated only when their payload is identical; delayed or out-of-order
sequences are rejected without mutating the projection. Duplicate release,
pause, decision, and replay requests must be idempotent or return a typed
conflict result; they must never create two active owners.

Pause transitions the lane and its claims to `paused`, emits explicit
replayable claim-paused transitions, and creates an incomplete
checkpoint with a bounded recovery instruction, and leaves the claims visible
until accepted, rejected, or explicitly transferred. `accepted` requires
checkpoint ID, actor ID, inspected resource keys, and at least one check
result. `rejected` and `unresolved` retain the checkpoint. `transferred`
requires a published replacement intent covering every checkpoint resource;
it creates inspectable replacement claims and emits claim-transfer and
replacement-grant audit events. A transferred checkpoint cannot later be
accepted.

- [ ] **Step 1: Write failing overlap and engine tests**

Pin tests for file/file, file/directory, directory/child, and unrelated path
behavior; shared-read compatibility; write/read conflict; dependency/config,
process/port, and Git exact-key conflicts; intent-before-claim rejection;
parallel independent claims; release-without-handoff rejection; handoff
coverage across all current claims; waiting then wakeup after release; the
approval API/event; ordered event replay with duplicate-ID dedupe and
delayed/out-of-order rejection; explicit paused-claim transitions;
pause/checkpoint; acceptance with and without evidence; replacement intent and
ownership transfer; transferred-checkpoint rejection; syntactically invalid
actors; and private-field exclusion.

- [ ] **Step 2: Run focused tests to verify failure**

Run: `node --test "packages/collaboration-domain/test/**/*.test.ts"`

Expected: FAIL because the package and engine do not exist.

- [ ] **Step 3: Implement overlap rules and engine transitions**

Keep overlap calculation separate from state mutation. Return typed result
objects for `granted`, `waiting`, `rejected`, `paused`, and `conflict` rather
than throwing for ordinary coordination outcomes.

- [ ] **Step 4: Run focused tests**

Run: `node --test "packages/collaboration-domain/test/**/*.test.ts"`

Expected: PASS with deterministic sequences and no duplicate active owners.

- [ ] **Step 5: Commit**

```bash
git add packages/collaboration-domain tsconfig.json
git commit -m "feat: add replayable coordination engine"
```

### Task 2 close-out gate (blocking Task 3)

Task 2's code is written and its focused tests pass, but the task is not closed out: the fixes
raised by the first final review are new code that no independent reviewer has examined, and the
last full repository check predates those edits. Close Task 2 before Task 3 starts.

- [ ] **Step 1: Close the one uncovered spec acceptance criterion**

The spec requires that "Original agent, replacement agent, and human acceptance paths are all
represented in the state model and audit record." `packages/collaboration-domain/test/engine.test.ts`
covers the human (`REVIEWER`) and the replacement agent (`REPLACEMENT`) but never the original
agent accepting its own checkpoint.

Add one test to that file: pause a lane, then decide the checkpoint with `actorId: ALEX` — the
actor whose lane was interrupted — supplying inspected keys and at least one check result, and
assert the checkpoint state becomes `accepted`, the paused claim is released, the lane reaches
`completed`, and the `checkpoint.decided` event carries `ALEX` as the deciding actor.

- [ ] **Step 2: Fresh read-only review of the Task 2 files**

Dispatch one fresh read-only reviewer over `packages/contracts/src/coordination.ts`,
`packages/contracts/src/index.ts`, `packages/contracts/test/coordination.test.ts`,
`packages/contracts/test/index.test.ts`, `packages/collaboration-domain/src/engine.ts`,
`packages/collaboration-domain/src/resource-overlap.ts`,
`packages/collaboration-domain/src/index.ts`, and both
`packages/collaboration-domain/test/*.test.ts`, plus the `tsconfig.json` and `pnpm-lock.yaml`
diff.

The reviewer must re-check the five previously raised findings explicitly, because each fix is
new code:

1. `applyEvents()` rolls back an entire batch when a later event is invalid or out of sequence.
2. Replay rebuilds request groups and waiting groups, so approval and idempotent retries work
   after a replay.
3. Release authorization matches the exact current claim IDs and canonical resource keys, not
   timestamps.
4. Replay validates claim identity, intent coverage, legal state transitions,
   replacement-resource equality, handoff claim binding, and checkpoint relationships.
5. Claimless pauses are rejected with `no-claims-to-pause`.

Expected: no Critical or Important findings.

- [ ] **Step 3: Run the full repository checks**

```bash
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
```

Expected: every command exits 0.

- [ ] **Step 4: Update the SDD ledger**

Record the Task 2 review verdict, the fix round, and the check results in
`.superpowers/sdd/2026-10-20-safe-parallel-change/progress.md`. The ledger currently records
Task 1 only.

- [ ] **Step 5: Inspect the working tree**

Run `git status --short` and `git diff` and confirm only the intended Task 1 and Task 2 files
changed. `node_modules/.pnpm-task-run-state-v1/*` and `node_modules/.pnpm/lock.yaml` are
task-runner artifacts: leave them in place, but never stage them.

### Task 3: Add the pure editor coordination presentation

**Files:**
- Create: `apps/desktop-extension/src/coordination/model.ts`
- Test: `apps/desktop-extension/test/coordination-model.test.ts`
- Modify: `apps/desktop-extension/package.json` — add `"@codehaven/collaboration-domain": "workspace:*"` to `dependencies`
- Modify: `apps/desktop-extension/tsconfig.json` — add `"references": [{ "path": "../../packages/collaboration-domain" }]`
- Modify: `pnpm-lock.yaml` — refreshed by `pnpm install --lockfile-only`

**Interfaces:**
- Consumes: Task 1 coordination records and Task 2 snapshot shapes.
  - `@codehaven/collaboration-domain`: `CoordinationSnapshot` = `{lanes: readonly LaneSnapshot[]; claims: readonly ClaimRecord[]; handoffs: readonly HandoffRecord[]; checkpoints: readonly CheckpointRecord[]; approvals: readonly ApprovalRecord[]; lastEventSequence: number}`; `LaneSnapshot` = `{laneId: LaneId; state: CoordinationLaneState}`; `ClaimRecord` = `CoordinationClaim` = `{schemaVersion, claimId, intentId, workspaceId, sessionId, laneId, actorId, resource: CoordinationResource, state: CoordinationClaimState, requestedAt, updatedAt}`; `HandoffRecord` = `CoordinationHandoff` = `{schemaVersion, handoffId, workspaceId, sessionId, laneId, actorId, claimIds, resourceKeys, decisionCodes, checks, unresolvedCodes, createdAt}`; `CheckpointRecord` = `CoordinationCheckpoint`.
  - `@codehaven/contracts`: `CoordinationCheckpoint`, `CoordinationCheckpointState` (`incomplete` | `accepted` | `rejected` | `transferred` | `unresolved`), `CoordinationClaimState` (`requested` | `granted` | `waiting` | `released` | `paused` | `transferred`), `CoordinationLaneState` (`active` | `waiting` | `paused` | `released` | `completed`), `CheckpointId`, `LaneId`, `SessionId`.
  - Both packages expose TypeScript sources (`"exports": { ".": "./src/index.ts" }`), so importing them needs no build step.
- Produces: `CoordinationPresentation`, `CoordinationItem`, `CoordinationAction`, `CheckpointOverlay`, `deriveCoordinationPresentation`, `buildRecoveryInstruction`.

Add a `deriveCoordinationPresentation(snapshot: CoordinationSnapshot)` pure function with no
`vscode` import. It produces visible rows for active lanes, granted claims, waiting claims,
released handoffs, and incomplete or unresolved checkpoints. Every row carries a stable ID, a
label, a description, a tooltip, a warning flag, and an explicit next action where one exists.
Waiting rows name the owning lane and the canonical resource key. Paused and incomplete rows say
the session may be incomplete. Accepted checkpoints stay inspectable but are not shown as active
claims.

Its public signatures are:

```ts
export type CoordinationActionKind = "accept" | "reject" | "transfer" | "unresolved";

export interface CoordinationAction {
  kind: CoordinationActionKind;
  checkpointId: CheckpointId;
  laneId: LaneId;
}

export interface CoordinationItem {
  id: string;
  label: string;
  description: string;
  tooltip: string;
  warning: boolean;
  action?: CoordinationAction;
}

export interface CheckpointOverlay {
  id: string;
  checkpointId: CheckpointId;
  laneId: LaneId;
  sessionId: SessionId;
  state: CoordinationCheckpointState;
  resourceKeys: readonly string[];
  path?: string;
  line?: number;
  recoveryInstruction: string;
}

export interface CoordinationPresentation {
  items: readonly CoordinationItem[];
  overlays: readonly CheckpointOverlay[];
}

export const deriveCoordinationPresentation: (
  snapshot: CoordinationSnapshot,
) => CoordinationPresentation;
export const buildRecoveryInstruction: (checkpoint: CoordinationCheckpoint) => string;
```

Ordering is deterministic: lanes, then claims, then handoffs, then checkpoints; within each
group, ascending `laneId` / `claimId` / `handoffId` / `checkpointId`. Row IDs are derived from
the record ID alone — `lane:<laneId>`, `claim:<claimId>`, `handoff:<handoffId>`,
`checkpoint:<checkpointId>` — so the same snapshot always produces the same IDs.

`buildRecoveryInstruction(checkpoint)` names the lane and session identifiers, the bounded
canonical resource keys, the interruption state, the interruption reason code, and the instruction
to inspect the checkpoint, the current diff, the resource claims, and the listed checks before
continuing or accepting the work, plus the warning not to assume the previous intent was
completed. It copies no prompt text, transcript text, shell output, credentials, environment
values, or source contents — only identifiers, canonical resource keys, states, and reason codes.
The same rule binds every row's label, description, and tooltip.

It must not merely echo `checkpoint.recoveryInstruction`. That field is the engine's pause-time
audit summary (`"Inspect checkpoint <id> for lane <laneId>; review the current diff and checks
before continuing."`); `buildRecoveryInstruction` composes the *session-facing* prompt from the
checkpoint's typed metadata and adds what the stored summary omits — the session ID, the
canonical resource keys, the interruption state, and the reason code.

The overlay is data only: `CheckpointOverlay` anchors to the checkpoint's optional `anchor`
(repository-relative path plus positive line number) and carries the canonical resource keys.
Nothing writes a comment, mutates a file, or calls a VS Code API. Accept, reject, transfer, and
unresolved are modelled as `CoordinationAction` command descriptors for a future host adapter;
no host adapter is written in this task. Accepting the marker as a source comment or handoff
note is a separate visible action and stays deferred with the host adapter.

- [ ] **Step 1: Write failing presentation tests**

Add `apps/desktop-extension/test/coordination-model.test.ts` asserting:

- the item order for a snapshot holding one lane, one granted claim, one waiting claim, one
  handoff, and one incomplete checkpoint;
- stable row IDs across two derivations of the same snapshot;
- `warning: true` for a waiting claim, a paused lane, an incomplete checkpoint, and an unresolved
  checkpoint; `warning: false` for a granted claim and an accepted checkpoint;
- a waiting row's description names the owning lane and the canonical resource key;
- an incomplete checkpoint row carries an `action` with `kind: "accept"` and the checkpoint's and
  lane's IDs; an accepted checkpoint carries no `action`;
- `buildRecoveryInstruction` contains the lane ID, the session ID, the canonical resource keys,
  the interruption state, the reason code, and the instruction to inspect the checkpoint, the
  diff, the resource claims, and the listed checks, plus the warning not to assume the previous
  intent was completed;
- `buildRecoveryInstruction` contains more than the checkpoint's stored `recoveryInstruction`
  summary — it is not a pass-through of that field;
- `buildRecoveryInstruction` and every row label, description, and tooltip contain none of
  `prompt`, `transcript`, `stdout`, `credential`, `secret`, `token`, or source text;
- the overlay for an incomplete checkpoint carries the checkpoint's anchor path and line when the
  checkpoint has one, and no path when it does not;
- derivation does not mutate the snapshot it is given.

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `node --test apps/desktop-extension/test/coordination-model.test.ts`

Expected: FAIL because `apps/desktop-extension/src/coordination/model.ts` does not exist.

- [ ] **Step 3: Wire the extension to the collaboration-domain package**

Add `"@codehaven/collaboration-domain": "workspace:*"` to `apps/desktop-extension/package.json`
`dependencies`, add `"references": [{ "path": "../../packages/collaboration-domain" }]` to
`apps/desktop-extension/tsconfig.json`, then refresh the lockfile metadata:

Run: `pnpm install --lockfile-only`

Expected: `pnpm-lock.yaml` gains the `@codehaven/desktop-extension` → `@codehaven/collaboration-domain`
importer entry and no other dependency changes.

- [ ] **Step 4: Implement the presentation model**

Create `apps/desktop-extension/src/coordination/model.ts` following the existing
`apps/desktop-extension/src/shell/model.ts` pattern: pure input-to-presentation functions, stable
row IDs, explicit warnings, no editor imports. Export `deriveCoordinationPresentation` and
`buildRecoveryInstruction` plus the types above.

- [ ] **Step 5: Run the focused tests**

Run: `node --test apps/desktop-extension/test/coordination-model.test.ts`

Expected: PASS.

- [ ] **Step 6: Run the repository checks**

Run: `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm test:integration && pnpm build`

Expected: every command exits 0 and the test count includes the new presentation tests.

- [ ] **Step 7: Commit**

Only after the user authorizes commits.

```bash
git add apps/desktop-extension/src/coordination/model.ts apps/desktop-extension/test/coordination-model.test.ts apps/desktop-extension/package.json apps/desktop-extension/tsconfig.json pnpm-lock.yaml
git commit -m "feat: add coordination presentation model"
```

### Task 4: Prove the two-lane Safe Parallel Change scenario

**Files:**
- Modify: `tests/integration/package.json`
- Modify: `pnpm-lock.yaml`
- Create: `tests/integration/coordination/two-lane.test.ts`

**Interfaces:**
- Consumes: Task 1 contracts, Task 2 engine, Task 3 presentation model.
- Produces: deterministic integration evidence for the approved Alex/Priya scenario.

Add two OpenCode-shaped fake clients in the test file or a test-local helper.
They publish intents, request claims, perform only actions authorized by the
engine, record handoffs, wait on overlaps, and simulate a disrupted connection.
Use fixed UUID fixtures for Alex, Priya, replacement agent, human reviewer,
workspace, session, and lanes.

The test must execute this sequence:

1. Alex claims the shared contract seam while Priya claims the extension model,
   fixtures, and an independent check resource.
2. Priya requests the shared contract seam and receives `waiting`, then keeps
   the independent resources active.
3. Alex publishes bounded handoff decisions/check results and releases the
   claim; Priya receives the release/wakeup event and records review acceptance.
4. Alex claims a dependency/config and Git-operation resource, then the test
   injects interruption. The engine pauses the claims and produces an
   incomplete checkpoint/overlay/recovery instruction.
5. The replacement lane inspects the checkpoint, runs a deterministic check,
   transfers the paused claim, and the human fixture accepts the checkpoint.
6. Replay from an earlier sequence and duplicate delivery reproduce the same
   final state without two owners or leaked private context.

Do not create commits, branches, worktrees, remote refs, or real processes in
this integration test. The test proves coordination only; source movement is
explicitly deferred to CP6.

- [ ] **Step 1: Add the integration dependency and write the scenario test**

The test should initially fail because the collaboration-domain package is not
yet resolvable from the integration workspace.

- [ ] **Step 2: Run the focused integration test to verify failure**

Run: `node --test tests/integration/coordination/two-lane.test.ts`

Expected: FAIL before wiring the package dependency/implementation.

- [ ] **Step 3: Wire the workspace dependency and complete the fake-client flow**

Add `@codehaven/collaboration-domain: workspace:*` to the integration package,
add the project reference through Task 2’s root `tsconfig.json` change, and
refresh only the workspace lockfile metadata with `pnpm install --lockfile-only`.
Use only typed engine calls and presentation functions. Assert final state,
event sequences, waiting/wakeup behavior, checkpoint decision, and privacy.

`tests/integration` needs no tsconfig of its own: the root `tsconfig.test.json`
already includes `tests/**/*.ts`, and both `@codehaven/contracts` and
`@codehaven/collaboration-domain` resolve to TypeScript sources, so no build
step precedes the test.

- [ ] **Step 4: Run the focused integration test**

Run: `node --test tests/integration/coordination/two-lane.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tests/integration/package.json pnpm-lock.yaml tests/integration/coordination/two-lane.test.ts
git commit -m "test: prove safe parallel change scenario"
```

## Verification and parallel execution

After all task reviews are clean, run the independent repository checks in
parallel where the environment allows, then reconcile the combined results:

```bash
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:e2e
pnpm build
```

The implementation workflow remains subagent-driven and sequential for shared
workspace safety: one fresh implementer per task, task reviewer, fix/re-review
loop, then a whole-branch reviewer. Parallelism is used for independent
read-only review/verification work and for the final independent check commands;
conflicting implementation agents are not dispatched concurrently.

## Exit criteria

- The contracts package validates the complete coordination wire shape and
  rejects unknown versions/fields and private-context fields.
- The domain engine never grants two conflicting active owners, enforces
  intent-before-claim, wakes waiters on release, replays ordered events, and
  preserves paused incomplete checkpoints.
- The audit record shows the original agent, the replacement agent, and the
  human each recording a checkpoint decision.
- The extension model renders active/waiting/paused/handoff states and produces
  a bounded recovery prompt plus non-committing overlay data.
- The deterministic two-lane integration test passes for Alex/Priya, release,
  review acceptance, interruption, transfer, human acceptance, replay, and
  duplicate delivery.
- No API/database/realtime/Git source movement/real OpenCode infrastructure was
  added to this slice.
- All existing repository checks pass.
