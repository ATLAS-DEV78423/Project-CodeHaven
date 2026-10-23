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

