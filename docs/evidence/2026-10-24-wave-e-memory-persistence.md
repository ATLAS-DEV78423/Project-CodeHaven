# Wave E — memory persistence — evidence bundle

**Date:** 2026-10-24
**Wave:** E (Fabric T7) — E1 migrations, E2 ingestion, E3 rebuild, E4 routes, E5 two-client sharing
**Authority:** `docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md` §5, "Wave E — Memory
persistence (Fabric T7)"
**Decision:** **the wave's gate is met — all four sentences.** An approved memory crosses clients, a
viewer cannot approve, a stale item is excluded with a reason, and a replayed stream rebuilds an identical
snapshot from the database.

Every clause below was produced by a command that ran on this machine against PostgreSQL 16.14 as a
non-superuser (`codehaven`, `rolsuper = false`, `rolbypassrls = false`). Nothing here is a status table:
each row names the test that carries the claim, and the section after it says what the test does not
prove.

## 1. An approved memory crosses clients

> an approved memory crosses clients

**Status: met, across two servers over one database.**

| Test | What it establishes |
|---|---|
| `a memory approved on one client is in the other client's agent-start package` (`apps/api/test/memory-agent-start-live.test.ts`) | two servers, each with its own pool and its own adapter set, over one schema. The owner proposes and approves on **process one**; the editor reads the memory on **process two** (`GET /memory` → `approved`) and asks for its agent-start package there. The package's `approvedMemory` contains the memory, and `renderedInstructions` contains its statement. `promptHash` is a sha256 of the rendered prompt |

Two servers rather than one because "two clients" is the subject: two tokens against one in-memory store
still share a process. The editor is a different **member**, not a second token for the owner, so the read
crosses both the process boundary and the authorization boundary.

**What it does not prove.** Freshness. The caller supplies the freshness results because only the caller
can see its checkout; this test supplies `fresh` for a path it never read. That is the trust boundary by
design — a lie about freshness misleads the caller's own agent, while authorization stays server-side — and
it means the *drift* half of the fabric is still unproven until CP4's index lands.

## 2. A viewer cannot approve

> a viewer cannot approve

**Status: met, over HTTP, at both the weakest and the next-weakest role.**

| Test | What it establishes |
|---|---|
| `only an owner may approve, and the approval is what the workspace reads` (`apps/api/test/memory-routes.test.ts`) | an editor proposes (`201`); a **viewer's** approval is `403`; an **editor's** approval is also `403`; the owner's is `200` and the item reads back `approved` |
| `an editor proposes, and a viewer reads it but may not propose` | a viewer reads the list (`200`) and is refused a proposal (`403`) — the scope rule is stricter than the matrix's "not a viewer" |

The two refusals are asserted separately because they are different claims. "A viewer cannot approve" is
the gate's sentence; "an editor cannot approve either" is the stronger one, and it is the one that proves
settling goes through `WORKSPACE_ACTION_MATRIX` rather than through the write rule that lets an editor
propose.

**What it does not prove.** That the policy is asked on every path in the system — only that these routes
ask it. The single-implementation claim rests on `createRoleMemoryPolicy` being the only policy the
service constructs, which is a property of the code, not of a test.

## 3. A stale item is excluded, with a reason

> a stale item is excluded with a reason

**Status: met, over HTTP, with the reason code on the wire.**

| Test | What it establishes |
|---|---|
| `an approved memory with anchors and no freshness result is excluded as stale` | an approved memory anchored to a path with a content hash, asked for with `freshness: []`, is absent from `approvedMemory` and present in `excluded` as `{ memoryId, reason: "stale" }` |
| `a proposal is not in the package: only a settlement is` | an approved-only rule: a proposed memory is excluded as `not_approved`, not silently included |

"Unproven is stale" is the fabric's rule, not this wave's: `selectMemoryForContext` treats an anchored
memory with no freshness result as doubtful. The wave's contribution is that the rule survives the
transport — the server does not soften it to make the package look fuller.

## 4. A replayed stream rebuilds an identical snapshot

> a replayed stream rebuilds an identical snapshot from the database

**Status: met, against PostgreSQL.**

| Test | What it establishes |
|---|---|
| `the cache equals a fresh replay of the log` (`apps/api/test/adapters/postgres-memory-fabric-live.test.ts`) | three appended events produce sequences `1, 2, 3`; the stored `memory_items` **deep-equal** `createMemoryProjection().rebuild(eventsFromTheDatabase).items` |
| `an append assigns the sequence and materialises the item` | an append returns sequence `1` and the materialised item carries its anchor and its workspace |
| `a retry is a duplicate, and a reused id with new content is refused` | the same event twice is `duplicate` at the original sequence; the same id with different content is `event_id_reuse` and leaves one row |
| `a private scope is refused before it can reach the shared log` | a `portable_user` event is refused and leaves the log and the projection empty |
| `one workspace cannot read another's memory` | the second read runs under another workspace's context and finds nothing — the tenant policy, not a filter in the adapter |

The equality is structural rather than tested-into-place: the adapter replays the log through the domain's
projection and replaces the cache with what it produced, so there is no second implementation to disagree
with. The test is what would catch a regression that introduced one.

## The decisions this wave had to make

| Decision | Why |
|---|---|
| the materialised projection is **rebuilt, never patched** | an incremental apply path is a second implementation of a 490-line projection. Rebuilding makes drift impossible rather than unlikely; the cost is O(n) per append, over a workspace's tens of events |
| `sequence` is assigned by the store under the workspace's advisory lock | the projection refuses a gap, so a producer computing `max + 1` would be racing, and losing a race would be a rejected write rather than a slow one |
| a duplicate is compared **without** the sequence | an honest retry carries the same id and content but may land at a different number. Comparing the number would refuse the one case idempotency exists for. `occurredAt` is compared as an instant, not a string |
| the append rules live in **one function** (`apps/api/src/memory-log.ts`) | the in-memory double for the route tests would otherwise be a second copy — the same mistake written twice, passing twice |
| a private scope is refused by the **service**, not only by the contract | the log is workspace-scoped and replayed by every member; accepting a private memory would be publishing it. The route answers `400` before the store is asked |
| `idempotency_key` is stored with **no unique constraint** | the dedupe rule is the projection's (`eventId` plus canonical content). A second uniqueness rule in the schema would be a second authority, and the two would disagree on the first honest retry |

## A contract defect this wave found and fixed

`portable_user` is private. The authorization layer says so — `ownerOf` and `isPrivate` in
`createRoleMemoryPolicy` both list it beside `user_private` — but the event layer's `rejectPrivateScope`
and the projection's `isPrivateScope` rejected only `agent_private` and `user_private`. A
`memory.proposed` event carrying `portable_user` therefore validated and applied, producing an item with no
workspace id: a record that does not know where it lives.

In memory that was a wrong item nobody could see. With a log it would have been a durable publication of
one user's private memory to every member who replays it. Both predicates now name all three scopes, with a
test in each package that loops over them.

## What this bundle does not prove

- **CI has still never run.** These commands ran on this machine.
- **Freshness from a real checkout.** See §1: the caller supplies it.
- **The bridge or the extension consuming the package.** No client asks for an agent-start package yet;
  the route exists and is proven, the caller does not.
- **Load.** Every suite is one or two clients. The advisory lock is exercised by two writers at most.
- **Private memory.** It is refused here by design, so nothing in this bundle proves the private half of
  the fabric — which is client-side and has no store.

## The commands

```
node node_modules/typescript/bin/tsc --build
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test \
  node --test "apps/api/test/adapters/*.test.ts"
DATABASE_URL=… node --test apps/api/test/adapters/postgres-memory-fabric-live.test.ts
DATABASE_URL=… node --test apps/api/test/memory-agent-start-live.test.ts
node --test apps/api/test/memory-routes.test.ts
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
```
