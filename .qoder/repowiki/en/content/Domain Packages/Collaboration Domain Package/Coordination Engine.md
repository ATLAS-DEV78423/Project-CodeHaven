# Coordination Engine

<cite>
**Referenced Files in This Document**   
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [engine.test.ts](file://packages/collaboration-domain/test/engine.test.ts)
</cite>

## Table of Contents
1. Introduction
2. Project Structure
3. Core Components
4. Architecture Overview
5. Detailed Component Analysis
6. Dependency Analysis
7. Performance Considerations
8. Troubleshooting Guide
9. Conclusion

## Introduction
The CoordinationEngine is the pure, deterministic coordination core that turns lane-scoped intents into resource claims, enforces ownership across lanes, manages handoffs and checkpoints, and exposes an immutable event log for durable replay. It is not a database or HTTP server: it is an in-memory state machine whose mutation surface returns both a value and an immutable list of events. The engine’s internal projection can be rebuilt exactly from those events through `applyEvents`.

Key design principles:
- Intent-first ownership: only published intents authorize claims.
- Lane-scoped control: each lane has one current intent, one actor, and one state.
- Claim lifecycle: requests become claims; claims transition between requested/granted/waiting/paused/released/transferred states.
- Handoff-bound releases: releasing a claim requires a matching handoff.
- Checkpoint governance: paused lanes require an explicit accepted, transferred, rejected, or unresolved decision.
- Deterministic replay: mutations are idempotent against the event sequence and preserve identity invariants.
- Secret boundary: payloads cannot leak private data such as prompts, transcripts, credentials, or source code.

## Project Structure
The coordination implementation lives in the collaboration domain package. The public interface is exported from a single engine module, while tests cover multi-lane contention, approval flows, checkpoint decisions, handoff requirements, and deterministic replay.

```mermaid
graph TB
  subgraph "Collaboration Domain"
    E["engine.ts<br/>CoordinationEngine implementation"]
    T["engine.test.ts<br/>Integration and unit tests"]
  end

  C["@codehaven/contracts<br/>Types, schemas, IDs"]
  R["resource-overlap.ts<br/>Canonical keys and overlap logic"]

  C --> E
  R --> E
  T --> E
```

**Diagram sources**
- [engine.ts:1-40](file://packages/collaboration-domain/src/engine.ts#L1-L40)
- [engine.test.ts:1-30](file://packages/collaboration-domain/test/engine.test.ts#L1-L30)

**Section sources**
- [engine.ts:1-40](file://packages/collaboration-domain/src/engine.ts#L1-L40)
- [engine.test.ts:1-30](file://packages/collaboration-domain/test/engine.test.ts#L1-L30)

## Core Components
The engine maintains these core projections:
- Intents: declared goals and resources per lane.
- Current intents: the latest intent per lane.
- Claims: per-resource ownership records with state transitions.
- Handoffs: review/delivery markers binding claim IDs to resource keys.
- Checkpoints: pause-and-decision boundaries for interrupted lanes.
- Lane states: active, waiting, paused, completed, released.
- Approvals: approval-mode claims waiting for human or policy approval.
- Waiting queue: FIFO groups of claims eligible to wake when earlier requests resolve.
- Event log: append-only, sequence-numbered events.

Every mutation method follows the same pattern:
1. Validate inputs and enforce trust boundaries.
2. Capture a snapshot of internal state.
3. Apply changes and emit events.
4. Return either success or an error result.
5. If an unexpected exception occurs, restore the captured snapshot so the mutation is atomic at the function level.

```mermaid
flowchart TD
  Start(["Mutation Entry"]) --> Validate["Validate input and trust boundary"]
  Validate --> Snapshot["Capture internal state snapshot"]
  Snapshot --> Mutate["Apply state changes and emit events"]
  Mutate --> Success{"Success?"}
  Success -->|Yes| ReturnOk["Return { status: 'ok', value, events }"]
  Success -->|No| ErrorResult["Return { status: 'rejected'|'conflict'|'waiting', code, events }"]
  Mutate --> Exception{"Unexpected exception?"}
  Exception -->|Yes| Restore["Restore captured snapshot"]
  Restore --> Throw["Rethrow non-mutation error"]
  Exception -->|No| Success
```

**Diagram sources**
- [engine.ts:201-270](file://packages/collaboration-domain/src/engine.ts#L201-L270)

**Section sources**
- [engine.ts:201-270](file://packages/collaboration-domain/src/engine.ts#L201-L270)

## Architecture Overview
The CoordinationEngine exposes a small but complete mutation API plus read APIs for snapshots and event replay.

```mermaid
classDiagram
  class CoordinationEngine {
    +publishIntent(input) CoordinationResult
    +requestResources(input) CoordinationResult
    +releaseClaim(claimId, laneId) CoordinationResult
    +approveClaim(claimId, laneId, approverId) CoordinationResult
    +publishHandoff(input) CoordinationResult
    +pauseLane(input) CoordinationResult
    +decideCheckpoint(input) CoordinationResult
    +applyEvents(events) CoordinationResult
    +snapshot() CoordinationSnapshot
    +eventsAfter(sequence) CoordinationEvent[]
  }

  class CoordinationResult {
    <<discriminated union>>
    +status: "ok" | "rejected" | "conflict" | "waiting"
    +value
    +code
    +events
  }

  class IntentRecord
  class ClaimRecord
  class HandoffRecord
  class CheckpointRecord
  class ApprovalRecord
  class CoordinationSnapshot

  CoordinationEngine --> IntentRecord : "creates"
  CoordinationEngine --> ClaimRecord : "manages"
  CoordinationEngine --> HandoffRecord : "records"
  CoordinationEngine --> CheckpointRecord : "governs"
  CoordinationEngine --> ApprovalRecord : "tracks"
  CoordinationEngine --> CoordinationSnapshot : "returns"
  CoordinationResult --> CoordinationSnapshot : "replay result"
```

**Diagram sources**
- [engine.ts:41-100](file://packages/collaboration-domain/src/engine.ts#L41-L100)
- [engine.ts:101-140](file://packages/collaboration-domain/src/engine.ts#L101-L140)
- [engine.ts:1770-1797](file://packages/collaboration-domain/src/engine.ts#L1770-L1797)

## Detailed Component Analysis

### Mutation Surface and Transaction Boundaries
Each public method is wrapped by `runMutation`, which captures a deep clone of the engine’s internal maps and collections before execution. On unexpected errors, the original state is restored. Controlled failures throw `CoordinationMutationError`, which is converted into a typed `rejected` or `conflict` result without mutating caller-visible state beyond emitted events.

Important guarantees:
- Function-level transaction boundaries.
- Idempotent replay through event ID and sequence checks.
- Deep cloning prevents shared-mutation bugs between live state and returned values.
- Private payload scanning blocks secrets from entering coordination records.

**Section sources**
- [engine.ts:201-270](file://packages/collaboration-domain/src/engine.ts#L201-L270)
- [engine.ts:141-176](file://packages/collaboration-domain/src/engine.ts#L141-L176)

### Intent Publication
`publishIntent` validates:
- No private payload.
- Valid object shape and schema.
- Workspace/session ownership.
- Lane is not paused, completed, or released.
- Lane actor matches the intent actor if already assigned.
- Intent ID uniqueness.

On success, it creates an intent record, sets the lane’s current intent and actor, initializes the lane state to active, and emits an `intent.published` event.

```mermaid
flowchart TD
  Start(["publishIntent"]) --> CheckPrivate["Reject private payload"]
  CheckPrivate --> ValidateShape["Validate schema and fields"]
  ValidateShape --> ValidateSession["Validate workspace and session"]
  ValidateSession --> CheckLaneState["Reject paused/completed/released lane"]
  CheckLaneState --> CheckActor["Enforce lane actor match"]
  CheckActor --> CreateIntent["Create unique intent record"]
  CreateIntent --> SetCurrent["Set current intent and lane actor"]
  SetCurrent --> EmitIntent["Emit intent.published event"]
  EmitIntent --> ReturnIntent["Return cloned intent"]
```

**Diagram sources**
- [engine.ts:580-630](file://packages/collaboration-domain/src/engine.ts#L580-L630)

**Section sources**
- [engine.ts:580-630](file://packages/collaboration-domain/src/engine.ts#L580-L630)

### Resource Requests and Claim Lifecycle
`requestResources` is where intents become claims.

Inputs are validated for:
- Private payload.
- Actor identity.
- Existing and current intent on the correct lane.
- Active lane state.
- Non-empty, well-formed, duplicate-free resource list.
- Internal resource conflicts within the same request.
- Coverage: every requested resource must be declared by the intent.

Claims are created per resource and grouped by intent and canonicalized resources. The engine then decides:
- Grant immediately if no conflict, no earlier waiting overlap, and no approval mode requirement.
- Queue as waiting if approval is required, there is an active conflict, or an earlier overlapping request is still pending.

Claim states evolve as:
- requested → granted
- requested → waiting
- waiting → granted (on release or checkpoint decision)
- granted → released
- granted → paused
- paused → released
- paused → transferred
- released/transferred → terminal

```mermaid
stateDiagram-v2
  [*] --> requested
  requested --> granted : "no conflict, no approval, no earlier wait"
  requested --> waiting : "approval required, conflict, or earlier overlap"
  waiting --> granted : "earlier group resolves and no new conflict"
  granted --> released : "handoff-bound release"
  granted --> paused : "checkpoint.pause"
  waiting --> released : "lane interruption or earlier-group release"
  paused --> released : "checkpoint.decided accepted"
  paused --> transferred : "checkpoint.decided transferred"
  released --> [*]
  transferred --> [*]
```

**Diagram sources**
- [engine.ts:632-851](file://packages/collaboration-domain/src/engine.ts#L632-L851)

**Section sources**
- [engine.ts:632-851](file://packages/collaboration-domain/src/engine.ts#L632-L851)

### Multi-Lane Contention Example
The test suite demonstrates three lanes requesting the same file for write access:
1. First lane receives an immediate grant.
2. Second and third lanes enter the waiting queue.
3. After the first lane publishes a handoff and releases its claim, the second lane becomes granted, while the third remains waiting.

This confirms FIFO ordering among earlier requests and exact-key overlap semantics for files and other resource kinds.

**Section sources**
- [engine.test.ts:90-145](file://packages/collaboration-domain/test/engine.test.ts#L90-L145)
- [engine.test.ts:201-230](file://packages/collaboration-domain/test/engine.test.ts#L201-L230)

### Approval Workflow Example
A resource declared with approval mode enters waiting even without an active conflict. The claim waits until approved. Once approved and eligible, the waking logic grants it according to FIFO order and conflict rules.

**Section sources**
- [engine.test.ts:232-245](file://packages/collaboration-domain/test/engine.test.ts#L232-L245)
- [engine.ts:501-560](file://packages/collaboration-domain/src/engine.ts#L501-L560)

### Handoff and Release Flow
A handoff binds:
- Lane identity.
- Claim IDs.
- Canonical resource keys.
- Decision codes.
- Checks.
- Unresolved reasons.

Releasing a claim requires a matching handoff for that lane and actor. Partial handoffs are allowed, but all currently held claims must be covered before wakeup proceeds. Releasing a claim without a prior handoff returns `handoff-required`.

```mermaid
sequenceDiagram
  participant Lane as "Source Lane"
  participant Engine as "CoordinationEngine"
  participant Other as "Waiting Lane"

  Lane->>Engine: publishHandoff(current claims and keys)
  Engine-->>Lane: ok with handoff record
  Lane->>Engine: releaseClaim(claimId, laneId)
  Engine->>Engine: validate handoff coverage
  Engine->>Other: wake eligible waiting claims
  Other-->>Engine: claim.granted events
  Engine-->>Lane: claim.released with handoffId
```

**Diagram sources**
- [engine.ts:901-1000](file://packages/collaboration-domain/src/engine.ts#L901-L1000)
- [engine.ts:851-900](file://packages/collaboration-domain/src/engine.ts#L851-L900)

**Section sources**
- [engine.ts:901-1000](file://packages/collaboration-domain/src/engine.ts#L901-L1000)
- [engine.ts:851-900](file://packages/collaboration-domain/src/engine.ts#L851-L900)
- [engine.test.ts:247-340](file://packages/collaboration-domain/test/engine.test.ts#L247-L340)

### Pause and Checkpoint Decision Flow
`pauseLane` interrupts owned granted claims into a checkpoint. It also cancels queued waiting claims for that lane because they do not hold a lease. A paused lane enters `paused` state, and its claims become `paused`.

`decideCheckpoint` supports four outcomes:
- accepted: release paused claims, mark lane completed.
- transferred: move paused claims to a replacement lane, mark source lane released.
- rejected/unresolved: resume paused claims and lane, and create a repair handoff describing what must be fixed.

Evidence validation requires inspected keys to be canonical and subset-of-checkpoint-resource-keys; acceptance requires full coverage.

```mermaid
flowchart TD
  Start(["decideCheckpoint"]) --> ValidateDecision["Parse and normalize decision"]
  ValidateDecision --> FindCheckpoint["Find incomplete checkpoint"]
  FindCheckpoint --> AlreadyDecided{"Already decided?"}
  AlreadyDecided -->|Yes| Conflict["Return conflict"]
  AlreadyDecided -->|No| ValidateKeys["Validate inspected keys"]
  ValidateKeys --> Accepted{"Decision == accepted?"}
  Accepted -->|Yes| FullEvidence{"Inspected keys cover all resource keys?"}
  FullEvidence -->|No| EvidenceMismatch["Reject evidence mismatch"]
  FullEvidence -->|Yes| ReleasePaused["Release paused claims"]
  ReleasePaused --> CompleteLane["Mark lane completed"]
  Accepted -->|No| Transferred{"Decision == transferred?"}
  Transferred --> ValidateReplacement["Validate replacement lane and intent"]
  ValidateReplacement --> GrantReplacement["Grant replacement claims"]
  GrantReplacement --> ReleaseSource["Mark source lane released"]
  Transferred -->|No| RejectOrUnresolved["Resume paused lane and claims"]
  RejectOrUnresolved --> RepairHandoff["Create repair handoff"]
  RepairHandoff --> EmitDecision["Emit checkpoint.decided"]
  CompleteLane --> EmitDecision
```

**Diagram sources**
- [engine.ts:1002-1236](file://packages/collaboration-domain/src/engine.ts#L1002-L1236)
- [engine.ts:1237-1430](file://packages/collaboration-domain/src/engine.ts#L1237-L1430)

**Section sources**
- [engine.ts:1002-1236](file://packages/collaboration-domain/src/engine.ts#L1002-L1236)
- [engine.ts:1237-1430](file://packages/collaboration-domain/src/engine.ts#L1237-L1430)
- [engine.test.ts:342-430](file://packages/collaboration-domain/test/engine.test.ts#L342-L430)
- [engine.test.ts:432-470](file://packages/collaboration-domain/test/engine.test.ts#L432-L470)

### Deterministic Replay via applyEvents
`applyEvents` accepts a batch of events and rebuilds the engine projection deterministically. It enforces:
- Schema validity.
- Workspace/session match.
- Unique event IDs.
- Monotonic sequence numbers.
- Correct claim transitions.
- Handoff existence and claim binding for releases.
- Checkpoint identity and evidence consistency.
- Replacement-grant linkage to transferred source claims.
- Post-batch invariant: a paused lane must not hold live granted or waiting claims.

This makes the event log the durable truth. Clients can persist events, restart processes, and recover the same coordination state.

```mermaid
sequenceDiagram
  participant Client as "Client"
  participant Engine as "CoordinationEngine"
  participant Projection as "Internal Projection"

  Client->>Engine: applyEvents([event1, event2, ...])
  Engine->>Engine: validate schema, session, sequence
  Engine->>Projection: applyEvent(event1)
  Projection->>Projection: update intents/claims/handoffs/checkpoints
  Engine->>Projection: applyEvent(event2)
  Projection->>Projection: update projection
  Engine->>Engine: assert replay lane/claim invariants
  Engine-->>Client: ok with snapshot and applied events
```

**Diagram sources**
- [engine.ts:1432-1797](file://packages/collaboration-domain/src/engine.ts#L1432-L1797)

**Section sources**
- [engine.ts:1432-1797](file://packages/collaboration-domain/src/engine.ts#L1432-L1797)
- [engine.test.ts:472-540](file://packages/collaboration-domain/test/engine.test.ts#L472-L540)

### Immutable Event Log and Read APIs
- `snapshot()` returns a shallow copy of lanes, claims, handoffs, checkpoints, approvals, and the last event sequence.
- `eventsAfter(sequence)` returns events after the given sequence number, deeply cloned.
- Events are appended with monotonically increasing sequence numbers starting at 1.

These read methods do not mutate state and return copies to prevent callers from corrupting the projection.

**Section sources**
- [engine.ts:1432-1490](file://packages/collaboration-domain/src/engine.ts#L1432-L1490)
- [engine.ts:1770-1797](file://packages/collaboration-domain/src/engine.ts#L1770-L1797)

### Trust Boundary: hasPrivateKey
All mutation inputs are scanned through `hasPrivateKey`, which rejects payloads containing sensitive fields such as prompt, transcript, stdout, credential, or source. This protects the coordination log and persisted snapshots from leaking agent secrets.

**Section sources**
- [engine.ts:141-176](file://packages/collaboration-domain/src/engine.ts#L141-L176)
- [engine.ts:580-630](file://packages/collaboration-domain/src/engine.ts#L580-L630)
- [engine.ts:901-1000](file://packages/collaboration-domain/src/engine.ts#L901-L1000)
- [engine.ts:1002-1060](file://packages/collaboration-domain/src/engine.ts#L1002-L1060)
- [engine.ts:1237-1280](file://packages/collaboration-domain/src/engine.ts#L1237-L1280)

### Cloning Strategy and Shared-Mutation Safety
The engine uses several cloning helpers:
- `cloneResource`: clones resource objects.
- `cloneIntent`: clones intent and nested arrays.
- `cloneClaim`: clones claim and resource.
- `cloneHandoff`: clones arrays and checks.
- `cloneCheckpoint`: clones arrays, anchor, and decision.
- `cloneJson`: generic JSON round-trip clone used for events.
- `sameResource` and `sameStringSet`: equality helpers used in conflict and key normalization.

Cloning happens around:
- Returned values.
- Emitted events.
- Captured mutation snapshots.
- Replay event application.

This reduces the risk of accidental mutation of shared objects between the engine’s internal state, external callers, and persisted logs.

**Section sources**
- [engine.ts:141-176](file://packages/collaboration-domain/src/engine.ts#L141-L176)
- [engine.ts:201-270](file://packages/collaboration-domain/src/engine.ts#L201-L270)
- [engine.ts:1432-1797](file://packages/collaboration-domain/src/engine.ts#L1432-L1797)

### CoordinationResult Discriminated Union
Every mutation returns `CoordinationResult<T>`:
- `ok`: contains a typed `value` and emitted events.
- `rejected`: indicates invalid input, authorization failure, missing prerequisite, or schema violation.
- `conflict`: indicates duplicate IDs, incompatible state, race-like conditions, or replay integrity failure.
- `waiting`: indicates the request was placed in the FIFO queue and may later become granted.

The discriminated union forces callers to handle success and each failure category explicitly rather than relying on exceptions for normal coordination outcomes.

**Section sources**
- [engine.ts:41-100](file://packages/collaboration-domain/src/engine.ts#L41-L100)
- [engine.ts:201-270](file://packages/collaboration-domain/src/engine.ts#L201-L270)

## Dependency Analysis
The engine depends on:
- Contracts for types, IDs, and schema validation.
- Resource overlap utilities for canonical keys and conflict detection.
- Test fixtures for multi-lane scenarios, approval workflows, checkpoint decisions, and replay verification.

```mermaid
graph LR
  Contracts["@codehaven/contracts"] --> Engine["engine.ts"]
  Overlap["resource-overlap.ts"] --> Engine
  Tests["engine.test.ts"] --> Engine
```

**Diagram sources**
- [engine.ts:1-20](file://packages/collaboration-domain/src/engine.ts#L1-L20)
- [engine.test.ts:1-30](file://packages/collaboration-domain/test/engine.test.ts#L1-L30)

**Section sources**
- [engine.ts:1-20](file://packages/collaboration-domain/src/engine.ts#L1-L20)
- [engine.test.ts:1-30](file://packages/collaboration-domain/test/engine.test.ts#L1-L30)

## Performance Considerations
- Claim grouping uses JSON-stringified tuples of kind, key, operation, and mode. Sorting and set comparisons are linear in the number of resources per request.
- Active conflict checking scans all claims and filters by state and overlap. For large claim counts, this is O(n) per resource.
- Waiting queue sorting happens during wake cycles; repeated wake loops continue until no more groups can be granted.
- Replay applies events sequentially and validates schema and identity for each event, making it safe but potentially expensive over long event streams.

Optimization opportunities:
- Index claims by resource tuple for faster conflict lookup.
- Defer heavy JSON comparisons unless necessary.
- Batch event application with bounded windowing if streams become very large.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
Common failure categories and their meanings:
- `private-payload`: Input contained sensitive fields such as prompt, transcript, stdout, credential, or source.
- `invalid-intent`, `invalid-request`, `invalid-handoff`, `invalid-pause`, `invalid-decision`: Input failed schema or field validation.
- `wrong-session`: Workspace or session does not match the engine’s configured identity.
- `lane-paused`, `lane-completed`, `lane-released`, `lane-not-active`, `lane-not-found`: Lane is not in a valid state for the operation.
- `lane-actor-mismatch`: Caller is not the lane’s owner.
- `intent-not-found`, `intent-not-current`, `intent-owner-mismatch`: Claim request references an invalid or stale intent.
- `invalid-resource`, `duplicate-resource`, `internal-resource-conflict`, `resource-not-covered`: Requested resources are malformed, duplicated, conflicting, or not declared by the intent.
- `claim-already-held`, `claim-id-already-used`, `claim-request-corrupt`, `claim-request-already-processed`: Duplicate or inconsistent claim state.
- `resource-conflict`, `earlier-request-waiting`, `approval-required`: Request is queued behind another lane or requires approval.
- `claim-not-found`, `claim-owner-mismatch`: Release targets a nonexistent or foreign claim.
- `handoff-required`: Release attempted without a matching handoff.
- `non-canonical-resource-key`: Resource key cannot be parsed.
- `checkpoint-resources-mismatch`, `checkpoint-evidence-mismatch`: Checkpoint resource or inspection evidence is invalid.
- `self-transfer`, `replacement-intent-required`, `replacement-intent-not-covered`, `replacement-lane-not-active`, `replacement-lane-not-empty`: Transfer validation failed.
- `event-id-already-used`, `event-sequence-not-monotonic`, `invalid-event-batch`, `replay-*`: Event replay integrity violated.

Best practices:
- Always inspect the `status` and `code` fields before assuming success.
- Persist emitted events and use `eventsAfter` to advance a replay projection.
- Never pass raw agent output, secrets, or credentials through coordination inputs.
- Treat `waiting` as a transient coordination state, not a permanent failure.
- Use `snapshot()` only for read views; do not mutate returned records.

**Section sources**
- [engine.ts:201-270](file://packages/collaboration-domain/src/engine.ts#L201-L270)
- [engine.ts:580-851](file://packages/collaboration-domain/src/engine.ts#L580-L851)
- [engine.ts:901-1430](file://packages/collaboration-domain/src/engine.ts#L901-L1430)
- [engine.ts:1432-1797](file://packages/collaboration-domain/src/engine.ts#L1432-L1797)

## Conclusion
The CoordinationEngine is a focused, deterministic coordination primitive. Its mutation surface converts lane intents into scoped claims, enforces FIFO contention and approval semantics, requires handoffs for releases, and governs pauses through checkpoints. Every mutation returns a discriminated `CoordinationResult` together with an immutable event log. The event log is the durable artifact: clients can persist it, recover from crashes, and replay it deterministically into a fresh engine projection. The combination of function-level transactions, deep cloning, strict schema validation, and `hasPrivateKey` makes the engine safe, auditable, and suitable as the core coordination layer for multi-lane resource management.

[No sources needed since this section summarizes without analyzing specific files]