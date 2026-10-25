# Shared Memory Fabric — implemented surface

This document describes the code that exists in the working tree, not the fabric design.
Everything here is pure domain code: no network, database, filesystem, or Git access. The only
external capability used is `node:crypto` hashing (`packages/memory-core/src/ids.ts`,
`packages/context-core/src/session-start.ts`).

## 1. Contracts — `packages/contracts/src/memory.ts`, `memory-events.ts`, `capabilities.ts`

`memory.ts` defines the record shapes the rest of the wave consumes. All objects are
`z.strictObject`, so an unknown key is a validation error rather than a passthrough.

| Constant | Value | What it bounds |
|---|---|---|
| `MEMORY_SCHEMA_VERSION` | `1` | item and proposal schema version |
| `MEMORY_STATEMENT_MAX_LENGTH` | `2000` | the one free-text field |
| `MEMORY_MAX_CLAIMS` | `32` | claims per item or proposal |
| `MEMORY_MAX_SOURCE_REFS` | `16` | provenance refs per record |
| `MEMORY_MAX_ANCHORS` | `32` | anchors per item |
| `MEMORY_ENTITY_NAME_MAX_LENGTH` | `256` | code-shaped entity names |

- Vocabularies: 5 scopes (`agent_private`, `user_private`, `session_shared`, `workspace_shared`,
  `portable_user`), 7 kinds, 8 statuses, 4 actor kinds, 8 source kinds, 19 entity kinds, and a
  closed 17-value relation vocabulary (`memoryRelationSchema`).
- `memoryAnchorSchema` is a discriminated union of 5 kinds. File and symbol anchors require a
  64-hex `contentHash`; commit anchors require a 40-hex commit. A `repoRelativePathSchema` rejects
  absolute, traversing, backslash, and NUL paths — proven by
  `packages/contracts/test/memory.test.ts` ("an item rejects an absolute anchor path", "…a
  traversing anchor path", "…a backslash anchor path").
- `memoryCodeSchema` accepts only lowercase codes (`^[a-z0-9][a-z0-9._:-]*$`), never prose.
  `MEMORY_SECRET_PATTERN` screens statements, symbols, source ref ids, reasons, and entity names.
  Proof: `packages/contracts/test/memory.test.ts` ("an item rejects a statement carrying a
  credential", "a claim rejects an entity name that is prose").
- `validateScope` requires `workspaceId` for `workspace_shared`, both ids for `session_shared`, and
  forbids `workspaceId` on `user_private`/`agent_private`. Proof:
  `packages/contracts/test/memory.test.ts` ("a private item must not carry a workspace id").
- Settlement rules: an `approved` item needs a source ref and a `user`/`system` author. Proof:
  "an approved item requires a source reference", "an approved item with an agent author is
  rejected".

`memory-events.ts` defines 12 event types over an envelope of `eventId`, `workspaceId`,
`sessionId?`, `sequence`, `schemaVersion`, `actorId`, `idempotencyKey`, `occurredAt`. Payloads are
strict; `memory.approved`, `memory.rejected`, `memory.superseded`, `memory.stale_confirmed`,
`memory.archived`, and `memory.conflict_resolved` require a `user` or `system` payload actor, and
the payload actor must equal the envelope actor. Proof:
`packages/contracts/test/memory-events.test.ts` ("an approved memory event rejects an agent
actor", "an event rejects a payload actor that differs from the envelope actor").

`capabilities.ts` adds two defaulted fields to `agentCapabilitiesSchema`:
`memoryContext: z.boolean().default(false)` and
`structuredMemoryProposals: z.boolean().default(false)`. Proof:
`packages/contracts/test/capabilities.test.ts` ("a capability set without the memory fields parses
with both disabled").

## 2. Event-sourced projection — `packages/memory-core/src/replay.ts`

`createMemoryProjection()` returns `apply`, `applyBatch`, `snapshot`, `eventsAfter`, `rebuild`.
Items, claims, conflicts, and the applied event log live in closed maps; there is no mutable graph
state.

- **Idempotency.** A repeated `eventId` with a byte-identical canonical JSON payload returns
  `{ status: "ok", applied: 0 }`. The same id with different content is rejected as
  `event_id_reuse`. Proof: `packages/memory-core/test/replay.test.ts` ("a duplicate event with an
  identical payload is ignored", "an event id reused with a different payload is rejected").
- **Sequencing.** `sequence` must equal `lastEventSequence + 1`; a higher value is `sequence_gap`,
  a lower one is `out_of_order`, and neither mutates state. `applyBatch` works on a clone and only
  commits on full success. Proof: "a sequence gap is rejected without mutating the projection",
  "an out-of-order event is rejected without mutating the projection", "a batch that fails applies
  nothing".
- **Scope screen.** An event whose payload carries `agent_private` or `user_private` is rejected as
  `private_scope` on both sides of the wire. Proof: "a private scope event is rejected".
- **Status transitions.** Content events (`proposed`, `approved`, `edited`, `refreshed`) write the
  item and replace its claims; transition events mutate status. `memory.refreshed` creates the
  successor and marks the predecessor's claims `stale`; `superseded`, `possibly_stale`,
  `stale_confirmed` carry through to claims; `archived` leaves the item and its claims queryable.
  Proof: "an approved event makes its claims current", "a refreshed event creates a successor item
  and stales its predecessor", "a superseded claim stays queryable as history", "an archived memory
  leaves the current edge set but stays in the snapshot".
- **Graph.** `snapshot()` projects entities and edges from claims and items on every call
  (`packages/memory-core/src/graph-projector.ts`); edges are never persisted.

## 3. Freshness — `packages/memory-core/src/freshness.ts`

`createAnchorResolver({ now? })` is a pure function over `LocalWorkspaceState`
(`headCommit`, optional `baseCommit`, `fileHashes`, optional `symbolHashes`, `changedPaths`). It
opens no file and runs no Git command.

| Anchor | Observation | Verdict |
|---|---|---|
| none | — | `fresh`, reason `no_anchors` |
| `file` | hash matches | `fresh` |
| `file` | hash differs | `stale` / `file_hash_changed` |
| `file` | path unknown, not in `changedPaths` | `unresolvable` / `file_missing` |
| `file` | path unknown but changed since base | `possibly_stale` / `file_missing` + `changed_path_overlap` |
| `symbol` | file hash differs | `possibly_stale` / `file_hash_changed` |
| `symbol` | symbol hash missing / differs | `unresolvable` / `symbol_missing`, `stale` / `symbol_changed` |
| `commit` | equals head / base / neither | `fresh` / `possibly_stale` / `stale` |
| `test` | always | `unresolvable` / `index_unavailable` |
| `session` | always | `fresh` |

Item state is the worst anchor verdict by the fixed order
`fresh < unresolvable < possibly_stale < stale`. Reasons are deduplicated codes, never prose.
Proof: `packages/memory-core/test/freshness.test.ts` (15 tests, including "the worst anchor state
decides the item state" and "a result carries no source contents").

Selection applies one extra rule: an anchored memory with no freshness result at all is treated as
`stale`; an unanchored memory with no result is fresh. Proof:
`packages/context-core/test/memory-context.test.ts` ("an anchored item with no freshness result is
excluded as stale", "an unanchored item with no freshness result is fresh").

## 4. Conflict model — `claims.ts`, `conflicts.ts`, `replay.ts`

- `claimTuple` normalizes a claim to `subject.name | predicate | object` (an object ref becomes its
  name). `claimsConflict` is true only for two `active` claims with the same subject and predicate
  and a different object.
- `detectConflicts(claims, { workspaceId?, openedAt? })` groups active claims by
  `subject|predicate` and emits one `MemoryConflictSet` per group with more than one object. The id
  is `deriveDeterministicId("conflict|workspace|subject|predicate")`, so it is stable when another
  memory joins the group. Ids are sorted. Proof: `packages/memory-core/test/conflicts.test.ts` ("a
  conflict set id is stable when a second claim joins", "a conflict set lists the competing memory
  ids sorted").
- Nothing is overwritten. Two memories asserting different objects both remain in the snapshot; the
  conflict set names both and `memory.conflict_opened` stamps `conflictSetId` on the item.
  `memory.conflict_resolved` records `acceptedMemoryId` instead of deleting the loser. Proof:
  `packages/memory-core/test/replay.test.ts` ("a conflict resolution records the accepted memory").

## 5. Determinism guarantees

- Every id is `sha256(namespace|fields)` truncated to 32 hex and formatted as a UUID
  (`deriveDeterministicId`); entity, claim, edge, and conflict ids all route through it.
- Snapshot items, claims, conflicts, entities, and edges are sorted by explicit string comparators
  before they leave the projection.
- `rebuild(events)` replays into a fresh projection and returns an equal snapshot. Proof:
  `packages/memory-core/test/replay.test.ts` ("a replayed stream rebuilds an identical snapshot").
- Ranking uses a total comparator chain (scope, kind, anchor overlap, confidence, createdAt, then
  id), so equal inputs always rank equally. Proof:
  `packages/context-core/test/memory-context.test.ts` ("ranking is deterministic for equal inputs").
- Export sorts items, claims, entities, and exclusions. Proof:
  `packages/memory-core/test/export.test.ts` ("the export is deterministic for the same snapshot").

## 6. Deferred fabric work and its blocking checkpoint

| Fabric task | Status | Blocked by |
|---|---|---|
| T5 bridge/extension memory commands | deferred | CP4 context seam wired into `apps/local-agent-bridge` |
| T6 adapter delivery (`structured`, `visible-first-turn`, `unavailable`) | deferred | CP5 `packages/agent-core` and a provider adapter |
| T7 backend persistence + authorization | deferred | CP3's durable event store, plus the `memory_items` / `memory_anchors` / `memory_events` tables `packages/db` does not have. CP2 identity, workspaces and roles are built, so identity is no longer the blocker. |
| T8 two-user/two-agent synchronization | deferred | T7 |
| T9 memory review-queue UI | deferred | T5's bridge commands |
| T11 security/ops evidence | partial — this threat model and the prompt contract only | T7 for the authenticated, audited remainder |

The local SQLite vault named in fabric T2 is also CP4; the projection here is the in-memory form
of the same model.

## 6a. Known integration defect: the authorization rule exists twice

This is recorded here because it is a property of *this* package's surface, not of a future task.

`packages/memory-core/src/policy.ts` ships `createDefaultMemoryPolicy()`, and it is what
`selectMemoryForContext` falls back to when no `scopePolicy` is supplied. Its `canPropose` returns
`true` for every actor and scope, and its `canApprove` accepts any `user` or `system` actor with no
role check.

The role-aware rule already exists: `authorizeMemoryScope` in
`packages/collaboration-domain/src/identity/memory-scope.ts` — a viewer reads workspace memory, an
editor writes it, a commenter writes session memory, private scopes require ownership. **It has no
production consumer.**

So the rule the fabric is documented to obey and the rule in its own selection path are two different
rules, and the permissive one is the one wired. Nothing is exploitable today because nothing calls
`selectMemoryForContext` outside tests — and the cross-system suite passes `memoryPolicy: {}`, so it
exercises the permissive default. It becomes a live authorization bypass the moment a bridge command
exposes `memory.approve`.

The fix is wave C of `docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md`: one
implementation, delegating to `authorizeMemoryScope`, with the interface moved into
`packages/contracts` so no new package edge is needed.

## 7. Package entry points

`packages/memory-core/src/index.ts` re-exports the nine modules; `packages/context-core/src/index.ts`
re-exports `memory-context`, `manifest`, `context-preview`, and `session-start`. Modules not listed
in the package barrel (`manifestAnchors`, `approxMemoryBytes`, `sourceKindOf`, `ManifestAnchor`,
`MEMORY_PROMPT_SECTIONS`) stay internal on purpose.
