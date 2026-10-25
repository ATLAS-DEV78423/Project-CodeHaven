# ADR-0001: Keep the off-roadmap pure-domain slices as unintegrated assets

- **Status:** Accepted
- **Date:** 2026-10-23
- **Deciders:** not recorded

## Context

The product sits at CP1. CP0's documentation gate is unmet and CP1.5 has not started, so CP1 has not
exited. CP2 through CP8 have not started.

Two substantial slices were nonetheless implemented on top of CP1, outside the checkpoint ladder:

- **Safe Parallel Change** — coordination contracts in `packages/contracts`, the pure coordination
  engine in `packages/collaboration-domain` (intents, claims, FIFO waiting, approvals, handoffs,
  pause/checkpoint, transfer, ordered replay), the editor presentation model in
  `apps/desktop-extension/src/coordination/`, and a deterministic two-lane integration test.
- **Memory Fabric (pure domain wave)** — memory and memory-event contracts, and the pure packages
  `packages/memory-core` (projection, replay, anchor freshness, conflict sets, graph projection,
  MemPalace import/export) and `packages/context-core` (agent-start memory prompt package, context
  manifest, preview).

Both depend only on `packages/contracts` and, transitively, `zod`. Neither performs I/O, network
access, database access, or editor API calls. Their state is: **complete as pure domain and green** —
370 package tests across the four packages, plus 15 cross-system tests under
`tests/integration/memory-coordination/`. They are **not integrated** into the product, and nothing
in them ships.

Every integration point they would need belongs to a checkpoint that does not exist:

| Integration point | Owner checkpoint | State |
|---|---|---|
| Identity, membership, roles, revocation for real authorization | CP2 | not started |
| Durable event store and authenticated realtime | CP3 | not started |
| Local code index, file hashes, freshness source in the bridge | CP4 | not started |
| `packages/agent-core` adapter contract and provider delivery | CP5 | not started |
| Git worktree transport for real coordination claims | CP6 | not started |

The risk this creates is explicit: a large body of tested code that cannot ship, cannot be exercised
by a user, and cannot be validated against the systems it was designed for until CP2/CP3/CP4/CP5
land. Its completeness is not product progress, and it does not close any CP1 gate.

## Decision

1. **Keep both slices as pure-domain assets.** No deletion, no rewrite. They stay in the tree as
   they are.
2. **Do not integrate them further.** No new wiring between the two slices, and no new consumer of
   either package, until the owning checkpoints exist.
3. **Do not build "unified conflict resolution", "memory lifecycle coordination", or "cross-system
   replay"** before CP2/CP3/CP4/CP5. The modelling for these is done; the integration has nothing to
   integrate with, and building it now would require inventing an identity model and an event store
   inside the pure domain.
4. **When integration starts, it enters through the ordinary roadmap order** — CP2, then CP3, CP4,
   CP5, and the shared-memory work at CP7 — not around it, and not as a parallel track.
5. **The one seam that exists today is recorded, not extended:** `"memory"` is a coordination
   resource kind, keyed by memory id, overlapping only on an identical key. Four memory-shaped
   coordination event types are defined and validated but nothing emits them.

## Consequences

**What this buys.** The domain logic and its tests are real and reusable: overlap and claim
semantics, deterministic event replay, projection rebuilds, anchor freshness, conflict sets, and the
agent-start prompt package are all proven behaviour rather than sketches. The contracts are settled
at `schemaVersion` 1, so CP2–CP7 consume a fixed wire shape instead of designing one under delivery
pressure.

**What it costs.** Unintegrated code that must be kept green while the product moves through
checkpoints that do not touch it. Drift is the real exposure: if CP2's identity shape, CP3's event
envelope, CP4's freshness inputs, or CP5's adapter contract differ from what these slices assume,
the slices must be reconciled, and that reconciliation is unpriced. The two event vocabularies
(coordination events and memory events) have never been reconciled with each other.

**Maintenance obligation.** These suites stay in the check set — `packages/*/test/**/*.test.ts` and
`tests/integration/**/*.test.ts`. They are not skipped, quarantined, or excluded to make a checkpoint
gate pass. If a checkpoint changes a contract these packages consume, the packages change in the
same wave, not later.

## Alternatives considered

**(a) Delete the slices and rebuild when the checkpoints arrive.** Rejected: it discards working
domain logic and the tests that pin it. The contracts and the replay/overlap semantics are the
expensive part, and rebuilding them at CP7 would be done under delivery pressure with less review
than they received now.

**(b) Keep extending them ahead of the roadmap.** Rejected: every additional task adds code with no
consumer and widens the surface that can drift. The dependency analysis is already settled; more
modelling does not shorten the path to CP2.

**(c) Integrate them now with placeholder persistence.** Rejected: placeholder persistence means
inventing the identity model, event store, and authorization decisions that CP2 and CP3 own, inside a
package whose value is that it has no I/O. It would need to be removed when the real checkpoints
land, and it would make "green" mean less.

## ADR process note

ADRs live in `docs/adr/`, numbered sequentially in order of acceptance, and named
`ADR-NNNN-short-slug.md`. The rule in `AGENTS.md` — `packages/contracts` gains no new runtime
dependency without an ADR — is satisfied by a file in this directory. The roadmap's CP0.2 artifact
list names a future `0001-editor-distribution` ADR; that decision has not been taken and is not
recorded here. Because this ADR was accepted first, it holds `0001`; when the editor-distribution
decision is taken it takes the next free number (`0002`), and the roadmap's CP0.2 filename should be
read as "the next free number" rather than a fixed `0001`.
