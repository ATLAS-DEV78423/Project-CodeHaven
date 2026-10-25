# Safe Parallel Change — Slice 1 Implementation Plan (Wave E5)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Each task names its files, its owning module and full interface, its testable assertions, and its verification command. Work each task TDD: write the named test file first, run it to see it fail for the right reason, implement, re-run. Commit after a task's verification passes — only when the user has authorized committing.

**Goal:** prove the Safe Parallel Change acceptance scenario as one deterministic in-process run: two OpenCode-shaped fake lanes join one logical workspace/session, publish intents before claiming, work independent resources in parallel, wait on the shared coordination contract without blocking their own work, receive an evidence-bound handoff and wake up, and recover an interrupted lane through a paused checkpoint with a durable, visible acceptance — with ordered event replay reproducing the entire run and no private context in any record.

**Architecture:** `packages/collaboration-domain` grows four pure modules — `session.ts`, `lanes.ts`, `context-package.ts`, `delivery.ts` — around the existing `engine.ts`, which stays the single coordination authority and the ordered durable event log. `tests/integration/coordination` gains the extracted fake-lane fixture, the protocol-gate test, and the acceptance run. No database, no transport, no new dependency, no source movement.

**Tech Stack:** Node `>=26.7.0`, pnpm `12.14.0`, TypeScript `6.0.3`, Biome `2.5.15`, `node --test`, zod reachable only through `@codehaven/contracts`. **No new npm dependencies.**

**Spec:** `docs/superpowers/specs/2026-10-20-safe-parallel-change-design.md` (accepted). Wave framing: `docs/superpowers/plans/2026-10-23-programme-execution-plan.md` §Wave E5. This plan extends, and does not rewrite: `packages/collaboration-domain/src/engine.ts`, `src/resource-overlap.ts`, `src/identity/*`, `apps/desktop-extension/src/coordination/model.ts`, `tests/integration/coordination/two-lane.test.ts`.

## Global Constraints

- ESM with `module`/`moduleResolution` = `nodenext`; every relative import carries the explicit `.ts` extension, as `engine.ts` does.
- `node --test` is the only test runner; `node:assert/strict` the only assertion library. No test framework, no TS loader, no new dependency of any kind.
- Biome is the only linter and formatter. `pnpm lint` and `pnpm format:check` pass unchanged. Stable commands: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm build`.
- Match the engine's idioms exactly: pure functions, injected `now`/`nextId`, `readonly` types, discriminated-union results, ordered event replay. The only permitted change to `engine.ts` is exporting the existing private `hasPrivateKey` guard (E5.2); no behaviour change.
- The engine owns coordination state and the event log for the process lifetime. No database, no file persistence, no realtime transport in this slice.
- Coordination only: no source moves between lanes. Git resources are claimable reservations; snapshot/apply/three-way merge is CP6.
- Privacy: no prompt, transcript, shell output, credential, secret, or source content enters any record, event, log, or test fixture. Every new module is covered by a private-word scan (`prompt`, `transcript`, `stdout`, `credential`, `secret`, `source`).
- Lanes are pre-authorized fixture principals. Workspace membership, roles, revocation, and human authorization stay CP2; `src/identity/*` already models that matrix and is not wired into the engine here.
- **Do not commit or push without explicit user authorization.**

## 1. Intent

This slice proves the spec's acceptance scenario as a deterministic in-process run. Alex and Priya — two OpenCode-shaped fake lanes on one logical workspace/session — publish intents before any write lease is granted, work independent resources concurrently, and when Priya needs the shared coordination contract she waits with the owner and release condition explained while her independent work proceeds. Alex's release publishes a handoff bound to the exact claim IDs with decisions and check evidence; Priya receives the release and the wakeup, reviews the evidence, and only then adapts her model. Alex's lane is then interrupted: it becomes paused and incomplete — never silently released — and a durable checkpoint with a recovery instruction is accepted by the resumed agent with both lanes able to see the decision. Ordered event replay reproduces the whole run, duplicate and out-of-order delivery cannot create a second owner, and no private transcript reaches any record.

## 2. Scope and non-goals

The product owner's builder-check decisions (spec §"Builder-check decisions for the first slice") bound this plan. They are restated as constraints, not re-opened:

1. **Coordination only.** No source moves between lanes. Git operations appear as claimable resources (`git:session-ref`) so the protocol reserves and displays them; snapshot/fetch/review/apply/three-way merge and conflict preservation are CP6.
2. **Deterministic fake clients first.** The acceptance run uses two OpenCode-shaped fake clients in CI. Real local OpenCode protocol/process smoke testing follows once the coordination contract is stable (E7).
3. **Replayable in-process durability.** The coordinator (`createCoordinationEngine`) owns state for the process lifetime and exposes ordered event replay (`applyEvents`, `eventsAfter`). Database-backed restart/recovery is deferred to the backend checkpoints.
4. **Pre-authorized lanes.** Fixtures contain fixed owner/editor/replacement/human principals. Full workspace membership, role enforcement, and revocation remain CP2.
5. **Coordinator protocol enforcement.** Intent and lease checks are enforced by the engine before a fake client may perform a modeled consequential action; E5.5 delivers that gate. The local bridge keeps owning local approval and process safety and is not coupled to this gate.
6. **Broad modeled resource coverage.** The protocol models files and directories, the shared contract seam (`symbol`), checks/processes/ports, dependency/config changes, Git operation claims, and agent interruption. Actual Git source movement, migrations, real process orchestration, and backend persistence stay outside the slice.

**Deferred beyond this slice, named so it is not mistaken for done:** CP6 (source movement, snapshots, apply, conflict preservation); CP2 (workspace authorization wired into the engine); E7 (real adapters, frozen capability manifest); E5.7 the Mission Control surface (scoped in §5, not designed); ephemeral presence/active-file state (programme E5.5's presence half — the acceptance scenario's only position signal is the durable pause anchor); lease duration, heartbeat, and no-progress recovery (spec §"Deferred decisions"); memory manifest delivery (E8 — this slice ships a bounded fixture manifest only).

## 3. The architecture as it will be

Dependency direction (no cycles; nothing new points *into* `engine.ts`):

```
@codehaven/contracts — zod schemas, canonical resource keys, branded IDs (unchanged)
        ▲
packages/collaboration-domain
  engine.ts             the coordination authority: intents, claims, handoffs, checkpoints,
                        approvals, lane lifecycle, ordered event log
  resource-overlap.ts   canonical keys, overlap, conflict predicates
  identity/*            the CP2 role matrix (exists; not wired in this slice)
  session.ts (E5.1) · lanes.ts (E5.2) · context-package.ts (E5.3) · delivery.ts (E5.4)
        ▲
tests/integration/coordination
  fake-lane.ts (E5.5) · acceptance-run.test.ts (E5.6) · protocol-gate.test.ts (E5.5)
        ▲ read-only
apps/desktop-extension/src/coordination/model.ts — presentation/overlay seam, unchanged
```

**The seams.** (1) `engine.ts` is the only writer of coordination state and the only event producer; every new module is a pure projection over its inputs or over an engine snapshot. (2) `session.ts`/`lanes.ts` answer "who is in the session"; the engine remains the sole authority on lane *coordination* state (`active`/`waiting`/`paused`/`released`/`completed`) — the two never overwrite each other, and E5.2 pins the division with a consistency test. (3) `delivery.ts` fans out only events the engine has already appended (`CoordinationResult.events`), so "broadcast only after commit" holds by construction. (4) The fake clients are the only OpenCode-shaped surface; the extension's `deriveCoordinationPresentation` stays the presentation seam and is not modified.

## 4. Tasks E5.1–E5.6

Ordered so each is independently verifiable; each ends with its own test command. The whole-slice check is §5.

### Task E5.1 — Session record, one base commit, pre-authorized membership

**Files:**
- Create: `packages/collaboration-domain/src/session.ts`
- Create: `packages/collaboration-domain/test/session.test.ts`

**Owning module and interface** — `session.ts`, all exports:

```ts
export type SessionPrincipal = {
  readonly userId: UserId;
  readonly role: WorkspaceRole;               // contracts WorkspaceRole; fixture table only
};
export type SessionRecord = {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly goal: string;                      // 1..500 chars — the bounded shared summary
  readonly baseCommit: string;                // /^[0-9a-f]{40}$|^[0-9a-f]{64}$/ — the one base both lanes start from
  readonly principals: readonly SessionPrincipal[];
  readonly state: "open" | "closed";
  readonly createdAt: string;
};
export type SessionInput = Omit<SessionRecord, "state" | "createdAt">;
export const GOAL_MAX_LENGTH = 500;
export type SessionRejectionCode =
  | "invalid-session" | "empty-principals" | "duplicate-principal" | "invalid-goal" | "invalid-base-commit";
export type SessionResult<T> =
  | { readonly status: "ok"; readonly value: T }
  | { readonly status: "rejected"; readonly code: SessionRejectionCode };
export const createSession = (input: SessionInput, now: () => string): SessionResult<SessionRecord>;
export const closeSession = (record: SessionRecord, now: () => string): SessionResult<SessionRecord>;
export const isSessionPrincipal = (record: SessionRecord, userId: UserId): boolean;
export const sessionPrincipal = (record: SessionRecord, userId: UserId): SessionPrincipal | undefined;
```

**Behaviour — assertions in `session.test.ts`:**
- `createSession` rejects, in this order: `invalid-session` when `workspaceIdSchema`/`sessionIdSchema` fail or the input is not an object; `empty-principals` for an empty list; `duplicate-principal` for a repeated `userId`; `invalid-goal` for a goal outside 1..500 chars; `invalid-base-commit` for a commit that is not 40 or 64 lowercase hex chars.
- On success: `state` is `"open"`, `createdAt` comes from the injected clock, and the same input plus a fixed clock produce deep-equal records (determinism).
- `closeSession` is idempotent: open → `"closed"`; closed → the same record unchanged with status `ok`.
- `isSessionPrincipal`/`sessionPrincipal` answer membership only: a known principal returns its record, an unknown user returns `false`/`undefined`, and neither mutates the record.

**Verification:** `node --test "packages/collaboration-domain/test/session.test.ts"` — PASS. Before `session.ts` exists the run fails with `Cannot find module`; every assertion above must fail for the right reason, then pass.

**Does not cover:** role enforcement beyond the fixture table (CP2), session persistence, invitations (E4), lease or heartbeat policy, the memory manifest (E5.3).

### Task E5.2 — Lane registry: join, leave, agent status, shared fields only

**Files:**
- Create: `packages/collaboration-domain/src/lanes.ts`
- Create: `packages/collaboration-domain/test/lanes.test.ts`
- Modify: `packages/collaboration-domain/src/engine.ts` — change `const hasPrivateKey` (line 197) to `export const hasPrivateKey`; no behaviour change.
- Modify: `packages/collaboration-domain/src/index.ts` — re-export `hasPrivateKey` from `./engine.ts`.

**Owning module and interface** — `lanes.ts`, all exports:

```ts
export type LaneAgentStatus = "idle" | "working" | "waiting" | "interrupted";
export type LaneJoinInput = {
  readonly laneId: LaneId;
  readonly actorId: UserId;
  readonly providerId: ProviderId;            // contracts providerIdSchema
  readonly capabilities: AgentCapabilities;   // contracts agentCapabilitiesSchema
};
export type LaneRecord = {                    // shared fields only — the whole record is publishable
  readonly laneId: LaneId;
  readonly actorId: UserId;
  readonly providerId: ProviderId;
  readonly capabilities: AgentCapabilities;
  readonly agentStatus: LaneAgentStatus;
  readonly joinedAt: string;
  readonly leftAt?: string;
};
export type LaneRejectionCode =
  | "session-closed" | "actor-not-authorized" | "lane-already-joined" | "lane-not-found"
  | "lane-left" | "invalid-lane" | "invalid-actor" | "invalid-provider"
  | "invalid-capabilities" | "private-payload";
export type LaneResult<T> =
  | { readonly status: "ok"; readonly value: T }
  | { readonly status: "rejected"; readonly code: LaneRejectionCode };
export interface LaneRegistry {
  join(input: LaneJoinInput): LaneResult<LaneRecord>;
  leave(laneId: LaneId): LaneResult<LaneRecord>;
  setAgentStatus(laneId: LaneId, status: LaneAgentStatus): LaneResult<LaneRecord>;
  lane(laneId: LaneId): LaneRecord | undefined;
  lanes(): readonly LaneRecord[];
}
export const createLaneRegistry = (session: SessionRecord, now: () => string): LaneRegistry;
```

**Behaviour — assertions in `lanes.test.ts`:**
- `join` validates with the contracts schemas and returns `invalid-lane`, `invalid-actor`, `invalid-provider`, `invalid-capabilities` respectively; a lane joins with `agentStatus: "idle"` and `joinedAt` from the injected clock.
- `join` refuses an actor that is not a session principal (`actor-not-authorized`), a closed session (`session-closed`), and a second join of the same `laneId` (`lane-already-joined`). Two lanes may join for the same principal.
- `join` rejects any input carrying a private field (`private-payload`) through the exported engine guard `hasPrivateKey` — the same list the engine enforces.
- `lanes()` returns shared fields only: `JSON.stringify(registry.lanes())` contains none of the private words, and the join input type has no field a transcript could travel in (the runtime guard catches a JS caller that adds one).
- `leave` is idempotent-ok for a joined lane (stamps `leftAt` once; a second call returns the record unchanged); `lane-not-found` for an unknown lane. A left lane rejects `setAgentStatus` with `lane-left`; an unknown lane with `lane-not-found`.
- Division of authority: after `registry.join`, `engine.snapshot().lanes` is still empty (the registry writes no engine state); after the lane publishes an intent both know the lane, and registry calls never change `engine.snapshot()`.
- Determinism: the same call sequence with a fixed clock produces deep-equal `lanes()` output.

**Verification:** `node --test "packages/collaboration-domain/test/lanes.test.ts"` — PASS, and `node --test "packages/collaboration-domain/test/engine.test.ts"` still passes unchanged after the `hasPrivateKey` export.

**Does not cover:** lane coordination state (the engine owns it), workspace roles/revocation (CP2), presence or active-file ephemeral state, the capability manifest's `providerVersion`/`detectedAt` (E7 freezes the full manifest).

### Task E5.3 — The shared session context package

Spec acceptance step 1: "Each receives the same session goal and the current approved project memory manifest." Nothing assembles that today; this is the shared-plan surface of the slice.

**Files:**
- Create: `packages/collaboration-domain/src/context-package.ts`
- Create: `packages/collaboration-domain/test/context-package.test.ts`

**Owning module and interface** — `context-package.ts`, all exports:

```ts
export type MemoryManifestItem = {
  readonly memoryId: string;      // opaque code: /^[a-z0-9][a-z0-9._:-]*$/ , ≤128 chars
  readonly scope: MemoryScope;    // contracts MemoryScope
  readonly contentHash: string;   // 64 lowercase hex — a reference, never the statement
};
export type SessionContext = {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly laneId: LaneId;
  readonly goal: string;
  readonly baseCommit: string;
  readonly resourceKinds: readonly CoordinationResourceKind[]; // every kind the protocol models
  readonly memoryManifest: readonly MemoryManifestItem[];
};
export type SessionContextRejectionCode = "invalid-lane" | "invalid-goal" | "invalid-manifest";
export type SessionContextResult =
  | { readonly status: "ok"; readonly value: SessionContext }
  | { readonly status: "rejected"; readonly code: SessionContextRejectionCode };
export const buildSessionContext = (input: {
  readonly session: SessionRecord;
  readonly laneId: LaneId;
  readonly memoryManifest?: readonly MemoryManifestItem[];
}): SessionContextResult;
```

`resourceKinds` is derived, not hand-listed: `coordinationResourceKindSchema.options` from `@codehaven/contracts`, cast to `readonly CoordinationResourceKind[]`. The kinds are the spec's resource-model table; the derivation keeps one source of truth.

**Behaviour — assertions in `context-package.test.ts`:**
- Two lanes built from the same session and manifest receive identical `goal`, `baseCommit`, `resourceKinds`, and `memoryManifest`; only `laneId` differs. Identical inputs produce deep-equal outputs; an omitted manifest defaults to `[]`.
- Rejections: `invalid-lane` when `laneIdSchema` fails; `invalid-goal` when the session goal is outside 1..`GOAL_MAX_LENGTH` (imported from `session.ts`, not re-declared); `invalid-manifest` for a hash that is not 64 lowercase hex, a scope outside `MemoryScope`, a duplicate `memoryId`, or an item carrying any fourth field (strict shape).
- The manifest carries hashes and bounded references only: `JSON.stringify(context)` contains none of the private words, and the three-field shape leaves no channel for statement text.
- `resourceKinds` equals the contracts enum options, and every kind round-trips through `parseCanonicalResourceKey` with a fixture key.

**Verification:** `node --test "packages/collaboration-domain/test/context-package.test.ts"` — PASS.

**Does not cover:** real memory items, statements, or freshness (E8/E9), context retrieval or excerpts (E6), per-lane divergence, or any prompt assembly.

### Task E5.4 — Durable-first delivery bus and client event cursor

The engine already sequences, dedupes, and replays events. What is missing is the transport seam the spec names: broadcast only after the durable write, plus a client cursor that dedupes by event id, detects gaps, and backs off boundedly.

**Files:**
- Create: `packages/collaboration-domain/src/delivery.ts`
- Create: `packages/collaboration-domain/test/delivery.test.ts`

**Owning module and interface** — `delivery.ts`, all exports:

```ts
export type CoordinationSubscriber = (events: readonly CoordinationEvent[]) => void;
export interface CoordinationBus {
  /** Fan out events the engine has already appended. Delivers exactly `result.events`. */
  publishResult<T>(result: CoordinationResult<T>): void;
  /** Returns the unsubscribe function. */
  subscribe(subscriber: CoordinationSubscriber): () => void;
  readonly subscriberCount: number;
}
export type CursorDecision =
  | { readonly status: "applied"; readonly event: CoordinationEvent }
  | { readonly status: "duplicate"; readonly event: CoordinationEvent }
  | { readonly status: "gap"; readonly expected: number; readonly received: number }
  | { readonly status: "delayed"; readonly expected: number; readonly received: number };
export interface EventCursor {
  apply(event: CoordinationEvent): CursorDecision;
  readonly sequence: number;   // last applied sequence; 0 before anything is applied
  readonly applied: number;    // count of applied events; duplicates excluded
}
export const createCoordinationBus = (): CoordinationBus;
export const createEventCursor = (): EventCursor;
/** Bounded exponential backoff in milliseconds: 100 * 2^attempt, clamped to 5000. */
export const retryDelayMs = (attempt: number): number;
```

**Behaviour — assertions in `delivery.test.ts`:**
- Bus: two subscribers each receive a published batch in order; after `unsubscribe()` the subscriber receives nothing and `subscriberCount` drops; a rejected/conflict result with empty `events` delivers nothing to anyone; an `ok` result's events reach every current subscriber exactly once.
- Durable-first: `publishResult` delivers exactly the events the engine appended — the test drives a real engine, publishes only results the engine returned, and asserts the subscriber's concatenated stream equals `engine.eventsAfter(0)`. A rolled-back mutation never reaches the bus because its events never leave the engine.
- Cursor: applying the next expected sequence returns `applied` and advances `sequence`; re-applying an already-applied id returns `duplicate`; a sequence above the expected one returns `gap` with both numbers; a sequence below the expected one with an unseen id returns `delayed`. All three non-applied outcomes leave `sequence` and `applied` unchanged. Re-delivering an entire already-applied log produces only `duplicate` decisions, so no second owner is possible.
- `retryDelayMs`: `0 → 100`, `1 → 200`, `2 → 400`, `5 → 3200`, `6 → 5000`, `99 → 5000` (bounded), a negative attempt is treated as `0`, and the function is monotonic non-decreasing.

**Verification:** `node --test "packages/collaboration-domain/test/delivery.test.ts"` — PASS.

**Does not cover:** real network transport, reconnect logic, server-side fan-out, persistence, or subscriber error isolation (test subscribers are trusted; a throwing subscriber is a test bug).

### Task E5.5 — Deterministic fake lane clients and the coordinator protocol gate

Builder-check decision 5 made concrete: the fake clients only ever perform a modeled consequential action the engine authorized, and a refused command produces no event and no bus delivery.

**Files:**
- Create: `tests/integration/coordination/fake-lane.ts`
- Modify: `tests/integration/coordination/two-lane.test.ts` — replace the inline `FakeLane` class, `makeEngine`, `assertNoPrivateWords`, and the id/resource constants with imports from `./fake-lane.ts`. In `runScenario`, create the session (four principals), the registry, and the bus; join the three lanes before their first `publishIntent`. **Every existing assertion stays unchanged**; joining emits no engine events, so the replay and snapshot assertions still hold.
- Create: `tests/integration/coordination/protocol-gate.test.ts`

**Owning module and interface** — `fake-lane.ts` (the extraction target is the existing class in `two-lane.test.ts` lines 106–357; move it verbatim, then add):

```ts
// Moved verbatim from two-lane.test.ts (lines 106–357): WORKSPACE, SESSION, ALEX, PRIYA,
// REPLACEMENT, REVIEWER, the three *_LANE ids, the six resource fixtures and their *_KEY
// constants, CURRENT_CLAIM_STATES, PRIVATE_WORDS, assertNoPrivateWords, makeEngine,
// acceptAsReviewer — and the class's existing members with their exact signatures:
// currentIntentId, heldClaims, publishIntent, request, release, reviewHandoff,
// interrupt, accept, transfer, drain.
export type ModeledAction = "write" | "execute" | "publish" | "review";

export class FakeLane {
  constructor(engine: CoordinationEngine, registry: LaneRegistry, bus: CoordinationBus,
    name: string, laneId: LaneId, actorId: UserId);        // registry and bus are new
  join(): LaneRecord;                       // registry.join; throws on any rejection
  drain(): readonly CoordinationEvent[];    // moved; now also feeds this lane's EventCursor
  /** A modeled consequential action. Requires a granted claim on the exact canonical
   *  resource key whose declared operation equals the action. */
  act(resourceKey: string, action: ModeledAction): ClaimRecord;
  readonly actions: readonly { readonly resourceKey: string; readonly action: ModeledAction }[];
}
```

Wiring rules the extracted client must follow: every engine call publishes its result to the bus (`bus.publishResult(result)`) only after the engine returned it — a thrown refusal publishes nothing; `drain()` feeds each received event through the lane's `EventCursor` and ignores `duplicate` decisions.

**Behaviour — assertions in `protocol-gate.test.ts`:**
- `act` throws, with `engine.snapshot().lastEventSequence` unchanged, when: no claim exists on the resource (message names the resource and action); only a `waiting` claim exists; or a granted claim's `resource.operation` differs from the action (a `read` claim cannot authorize `write`).
- `act` on a granted claim with a matching operation succeeds, appends to `actions`, and emits no coordination event (a modeled action is local work; only coordination commands are events).
- `publishIntent` from a lane that never joined throws before the engine is touched (`lane-not-joined`); from a lane that left, throws (`lane-left`); no event either way.
- A refused `requestResources` (resource not covered by the intent) throws in the client and the bus delivers nothing (subscriber call count stays 0); an `ok` or `waiting` result publishes exactly its own events.
- The gate holds under replay: a second engine built by `applyEvents` of the full log has the same claims, and a fake client against it still cannot `act` without a granted claim.

**Verification:**
```
node --test "tests/integration/coordination/protocol-gate.test.ts"
node --test "tests/integration/coordination/two-lane.test.ts"
```
Expected: PASS for both; `two-lane.test.ts` reports the same test names and counts as before the extraction.

**Does not cover:** a real OpenCode process or protocol (E7), local approvals (the bridge owns them), adapter capability detection, or any action beyond the five modeled operations.

### Task E5.6 — The acceptance run

**Files:**
- Create: `tests/integration/coordination/acceptance-run.test.ts`
- Modify: `.github/workflows/ci.yml` — none required; line 26 already runs `pnpm test:integration`, and the new file lands under `tests/integration/`. Add a comment above that step naming the acceptance run so the gate is discoverable.

**Owning module and interface** — the test file owns no production interface. It consumes, unchanged: `createSession`/`createLaneRegistry`/`buildSessionContext`/`createCoordinationBus`/`createEventCursor`/`retryDelayMs` (E5.1–E5.4), `createCoordinationEngine` (existing), `FakeLane` (E5.5), and `deriveCoordinationPresentation`/`buildRecoveryInstruction` from `desktop-extension/coordination` (existing).

**Behaviour:** the file runs the spec's nine-step sequence exactly as written in §5 of this document, one `test()` per acceptance criterion, all reading one shared scenario run (the `runScenario` pattern `two-lane.test.ts` already uses — run once at module scope, assert per test).

**Verification:**
```
node --test "tests/integration/coordination/acceptance-run.test.ts"
node --test "tests/integration/**/*.test.ts"     # pnpm test:integration
```
Expected: PASS; the whole-slice check in §5 then runs green.

**Does not cover:** the Mission Control surface (E5.7), source movement of any kind, real providers, and any CI job beyond the existing `pnpm test:integration` step.

## 5. The acceptance run

The run lives in `tests/integration/coordination/acceptance-run.test.ts`: one deterministic scenario at module scope, one `test()` per acceptance criterion. The fake clients are Alex (coordination-contract lane) and Priya (editor-experience lane), plus the fixture replacement and human principals.

**The sequence** (spec §"Safe Parallel Change acceptance scenario", steps 1–9):

1. **Join.** Create the session (`goal`, one `baseCommit`, four principals), the registry, the engine, and the bus. Alex and Priya `join()`, then each calls `buildSessionContext`. Assert: two distinct identities on one `sessionId`; identical `goal`, `baseCommit`, `resourceKinds`, and `memoryManifest`; only `laneId` differs.
2. **Proposals before leases.** Both lanes `publishIntent` listing probable paths and resources (Alex: contract, dependency, git; Priya: model, fixtures, check, contract). Assert two `intent.published` events and **zero** claims — the overlap is recorded before any write lease exists.
3. **Parallel work.** Alex requests the contract → `granted`; Priya requests model + fixtures + check → `granted`. Assert 4 granted claims and exactly one owner per canonical resource key.
4. **The overlap waits.** Priya requests the contract → `waiting` / `resource-conflict`. Assert her other three claims are still `granted` (unrelated work unblocked) and the presentation model names the holding lane for the waiting claim.
5. **Handoff and wakeup.** Alex `act`s `execute` on the check resource (the focused contract tests), publishes a handoff carrying the exact claim ID, decision codes, and check evidence, then releases. Assert the `claim.released` event references the handoff id; Priya's cursor receives `handoff.published`, `claim.released`, then `claim.granted` (the wakeup) in order; `reviewHandoff` reads the evidence out of the received event, not from a caller-supplied value.
6. **Acceptance before adapting.** Priya records her review; assert it carries Alex's `decisionCodes` and check ids. Assert no source movement: the action log holds only modeled `write`/`execute`/`publish`/`review` actions, and no action ever targeted `git:session-ref` (reserved, never applied).
7. **Interruption.** Alex claims dependency + git, then `interrupt`s with an anchor. Assert the checkpoint is `incomplete`; the claims are `paused`, not released; `lane.paused` and `claim.paused` events exist; `deriveCoordinationPresentation` yields exactly one overlay anchored at the contract path/line; the recovery instruction names the lane, the paused resource keys, the reason code, and asks for verification, and is ≤ 500 chars.
8. **A durable, visible decision.** The resumed Alex accepts with inspected keys covering every paused resource plus check evidence. Assert `checkpoint.decided` with `actorId` = Alex; both lanes' cursors observe it; the lane completes; the decision is in the audit record (`snapshot().checkpoints`). The replacement-agent and human paths are proven by `two-lane.test.ts` and are not re-run here.
9. **The integration gate.** Replay: a fresh engine applies the whole log in two halves at event boundaries → `snapshot()` deep-equals the live engine. Duplicates: re-applying the full log yields zero applied events and an unchanged snapshot. Delayed: a late event is refused without mutating the projection. Privacy: `JSON.stringify` of every event and of both recovery instructions contains none of the private words. Validation: every event parses through `coordinationEventSchema`.

**What the CI job asserts.** `.github/workflows/ci.yml` line 26 runs `pnpm test:integration`, which globs `tests/integration/**/*.test.ts` — so this file is the gate. CI asserts: the acceptance run passes; `two-lane.test.ts` still passes unchanged; `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm build` remain green; no new dependency appears in any `package.json`.

**The check line for the whole slice:**

```bash
node --test "packages/collaboration-domain/test/*.test.ts"
node --test "tests/integration/coordination/*.test.ts"
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
node node_modules/typescript/bin/tsc --build
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
```

Expected: every run PASSes; `engine.test.ts` and `two-lane.test.ts` pass unchanged — their current test names and counts are the baseline, do not weaken them; no diff in `pnpm-lock.yaml`.

**E5.7, scoped not designed.** The Mission Control surface (participants, lanes, plan, activity, no private transcript) consumes this slice's seams — `deriveCoordinationPresentation` over `engine.snapshot()`, the bus for live updates, the session context for the shared plan — and is planned with the editor wave. Nothing in this slice may be shaped to pre-empt it.

## 6. Risks and mitigations

| Risk | Mitigation |
|---|---|
| A lease is mistaken for a complete conflict solution | Coordination only; `git:session-ref` is a reservation; acceptance-run step 6 asserts no source movement; worktrees/three-way merge stay the CP6 data-loss boundary |
| A crashed agent blocks work forever | Paused/recoverable claims, explicit transfer, visible checkpoint, human override — engine-enforced, exercised by `two-lane.test.ts` (transfer + human acceptance) |
| An agent accepts its own incomplete work | The engine requires inspected keys covering every resource plus check evidence; step 8 asserts the evidence; review is never apply |
| Delivery reorders or duplicates events | Engine sequences and dedupes by event id; the cursor refuses gap/delayed without mutating; step 9 replays, duplicates, and delays |
| The recovery prompt leaks private context | Built from typed metadata only (ids, keys, states, codes); private-word scan over every event and both instructions in step 9 |
| "Any participant can accept" becomes unauthorized mutation | Fixture principals are pre-authorized; the engine enforces actor syntax and lane ownership; every decision is a durable `checkpoint.decided` event; CP2 wires the role matrix |
| The product becomes a global lock manager | Overlap is advisory coordination; Git remains the integration mechanism; the `symbol` kind warns rather than blocks |
| Two sources of lane truth (registry vs engine lane state) | Division pinned in §3 and by the E5.2 consistency test: the registry writes no engine state and emits no events |
| Replay batch boundaries (engine `ponytail:` notes: a batch split across `applyEvents` stays pending; a decision split across batches is rejected) | Step 9 applies the log in two halves at event boundaries chosen after the full log exists; a mid-decision split is rejected by design and asserted as such |
| Event-id or sequence collisions under a coarse clock; handoff/claim binding drift | The deterministic `makeEngine` clock ticks per call and replay uses the same factory; `appendEvent` rejects reuse and non-monotonic sequences; release requires a handoff covering exactly the current claim ids, asserted in step 5 |

## 7. Open questions

Each has a recommended default so implementation is never blocked. None of these re-opens a builder-check decision; those are restated in §2 as settled.

| # | Question | Recommended default |
|---|---|---|
| 1 | Exact length bound for the injected recovery prompt — the spec says "bounded" without a number | The engine's stored `recoveryInstruction` stays within the contracts 500-char summary bound; acceptance-run step 7 asserts ≤ 500 and fails loudly rather than truncating. The extension's longer presentation string is unchanged |
| 2 | How much of the capability manifest a joining lane declares — E7.1 freezes the full manifest later | Validate `providerId` + `agentCapabilities` from the existing contracts schemas only; `providerVersion`/`detectedAt` arrive with the adapters |
| 3 | What the "current approved project memory manifest" contains — E8 owns real memory | Fixture items carrying `memoryId`/`scope`/`contentHash` only; the acceptance run asserts two items and no statement text |
| 4 | Whether the acceptance run deserves its own named CI job | No new job: `pnpm test:integration` (ci.yml:26) already gates it; revisit only if the integration suite outgrows one step |
| 5 | Lease duration, heartbeat, and no-progress recovery (spec §"Deferred decisions") | No expiry in this slice: a lease ends only by release, pause, or transfer, and the acceptance run asserts no lease disappears without a corresponding event |

## Self-Review

**Spec coverage.** The spec's acceptance criteria map to acceptance-run steps: join and distinct identities (1); intent before lease (2); parallel independent work (3); waiting without blocking (4); structured handoff, wakeup, and evidence received (5); paused-not-completed interruption (7); non-committing overlay and bounded recovery prompt (7); original/replacement/human acceptance paths (8 plus `two-lane.test.ts`'s transfer and human acceptance); duplicate/delayed/out-of-order safety and ordered replay (9); no source movement (6); privacy (9); green repository checks (the check line). Builder-check decisions 1–6 are §2's constraints; decision 5 is E5.5's deliverable.

**Placeholder scan.** No TBD, no "add error handling", no "similar to Task N". Where a name depends on existing code the plan cannot quote without lying, it says so: E5.5 names the extraction target by file and line range (`two-lane.test.ts` lines 106–357) and instructs a verbatim move.

**Type consistency.** `createLaneRegistry(session, now)` and `buildSessionContext` consume E5.1's `SessionRecord`; the latter imports `GOAL_MAX_LENGTH` from `session.ts` rather than re-declaring it; `FakeLane`'s constructor takes the registry and bus from E5.2/E5.4; `hasPrivateKey` is exported by E5.2 and consumed only by `lanes.ts`. Every new interface in §4 is written out in full; E5.5's moved members are pinned to their source lines instead of re-quoted. §5 consumes exactly these signatures.

**Known risk.** E5.5's extraction touches a passing test file. If `two-lane.test.ts` fails after the move, the cause is the constructor change (registry/bus parameters), not the moved code: revert to the inline class, land the gate test against it, and re-attempt the extraction as its own commit.
