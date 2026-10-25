# Memory Fabric ↔ Safe Parallel Change: what the integration actually is

**Status:** accurate as of 2026-10-23. This replaces the architecture description that lived in the
deleted `README-integration.md` and `IMPLEMENTATION_SUMMARY.md`, both of which described automatic
cross-system wiring that does not exist.

## The one real seam: memory is a coordination resource

The integration is a single, narrow, deliberate decision:

```ts
// packages/contracts/src/coordination.ts
export const coordinationResourceKindSchema = z.enum([
  "file", "directory", "memory", /* … */ "git",
]);
```

A memory item is claimable exactly like a file. Its canonical key is the memory id, and
`resourcesOverlap` in `packages/collaboration-domain/src/resource-overlap.ts` treats it as
overlapping only on an identical key:

```ts
if (left.kind === "memory" || right.kind === "memory") {
  return left.kind === right.kind && left.key === right.key;
}
```

Everything else follows from that: exclusive memory writes queue behind one lane, shared memory
reads run concurrently, and a write against a held read waits — all through the ordinary claim
machinery, with no memory-specific branch in the engine.

Four durable event types exist for memory-shaped coordination
(`memory.intent.published`, `memory.claim.requested`, `memory.claim.approved`,
`memory.checkpoint.decided`), with strict payload schemas. They are defined and validated; nothing
in the engine emits them yet.

## What is *not* wired

The old documents claimed three automatic flows. None exist in code:

| Claimed flow | Reality |
|---|---|
| Creating a memory item creates a coordination intent. | No. `memory-core` has no dependency on `collaboration-domain` and never publishes an intent. The caller composes the two. |
| A coordination decision drives memory item lifecycle. | No. `decideCheckpoint` writes claims and handoffs; it does not touch memory items. |
| A unified conflict resolver spans both systems. | No. `memory-core` has conflict *sets* for competing claims; the engine has resource *overlap*. They are independent and have never been reconciled. |

The cross-system test suite (`tests/integration/memory-coordination/`) proves the seam works by
composing both systems **in the test**: a lane claims a memory resource, the memory is proposed and
approved through the projection, the handoff is published, and the agent-start prompt package is
built from the resulting items. That is a legitimate integration test of the seam — it is not
evidence of automatic wiring.

## Why the wiring is deferred

Automating the two directions needs things that do not exist yet:

- **Memory → intent.** Needs a durable memory event store and a session/lane identity to attribute
  the intent to: CP3 (durable events) and CP2 (identity).
- **Decision → lifecycle.** Needs the same, plus an authorization model that can say whether a
  coordination decision is allowed to approve shared memory: CP2.3 (role/action matrix).
- **Unified conflict resolution.** Needs both of the above to have anything to resolve.

Building it now would mean inventing an event store and an identity model inside the pure domain —
exactly the kind of scaffolding the repository's own plans refuse to add.

## Where each side stands

| Side | State | Entry point |
|---|---|---|
| Memory Fabric | pure domain complete (contracts, projection, freshness, prompt package, MemPalace import/export) | `packages/memory-core`, `packages/context-core` |
| Safe Parallel Change | pure domain complete (intents, claims, handoffs, checkpoints, replay) | `packages/collaboration-domain` |
| The seam | `kind: "memory"` resource + four event schemas + cross-system tests | `packages/contracts/src/coordination.ts` |

Deferred work and its blockers are listed in `docs/handoffs/2026-10-23-unified-status-and-plan.md` §7.

## One rule, and where it lives (resolved 2026-10-24)

This section used to record a duplicate: `authorizeMemoryScope` (correct, no production caller) and
`createDefaultMemoryPolicy` in `memory-core` (role-blind, and the one actually reached as a fallback
inside `selectMemoryForContext`). A viewer approving workspace memory passed every test in the
repository, because the cross-system suite passed `memoryPolicy: {}` and never touched the role rule.

Wave C removed the duplicate:

| Piece | Where | Role |
|---|---|---|
| `MemoryPolicy` (the interface) | `packages/contracts/src/memory-policy.ts` | the seam both sides already depend on — no new package edge |
| `authorizeMemoryScope` (scope × role × operation) | `collaboration-domain/src/identity/memory-scope.ts` | the scope rule |
| `WORKSPACE_ACTION_MATRIX` (`memory.approve`, `memory.archive`, …) | `collaboration-domain/src/identity/actions.ts` | the approval rule |
| `createRoleMemoryPolicy` | `collaboration-domain/src/identity/memory-policy.ts` | **the only implementation**; composes the two rules |
| `selectMemoryForContext` | `context-core/src/memory-context.ts` | requires `scopePolicy`; the runtime fallback denies |

`createDefaultMemoryPolicy` is deleted. The cross-system suite now builds the real policy from a real
workspace role and asserts that a viewer, a commenter and an editor are all refused workspace-memory
approval while the owner is allowed.

**A conflict surfaced while wiring it, and the stricter rule won.** `authorize(editor,
"memory.approve", memory)` denies and `authorizeMemoryScope(editor, "workspace_shared", "write")`
allows, because the scope rule has one `write` where the product has two acts — proposing content and
settling it. Settling now goes through the matrix (owner-only); proposing stays on the scope rule,
which is stricter there anyway. Private scopes are decided by ownership alone: a commenter's own
`user_private` note is not a workspace approval. `packages/collaboration-domain/test/memory-policy.test.ts`
pins the agreement rather than restating either rule.

**What the policy does not do.** It answers authorization, not addressing. Whether an item belongs to
the caller's workspace, session or lane is `sameIdentity` in `context-core`, applied before the policy
is consulted. Both gates must pass.
