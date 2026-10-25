# ADR-0007: the checkout observer is a package, not an app

- **Status:** Accepted
- **Date:** 2026-10-25
- **Deciders:** not recorded
- **Amends:** E6.4 of `docs/superpowers/plans/2026-10-23-programme-execution-plan.md` (the producer's
  first home) and Task 4 of `docs/superpowers/plans/2026-10-25-cp4-preview-execution.md` (the wiring
  that forced the call)

## Context

The memory fabric's freshness resolver (`createAnchorResolver`, `packages/memory-core`) is a pure
function over `LocalWorkspaceState`: a head commit, an optional merge-base, one sha256 per tracked
file, and the paths that differ from HEAD. Somebody has to observe that. The producer
(`collectLocalWorkspaceState`) was written in `apps/local-agent-bridge` during E6.4, on the
expectation that the bridge would be its only caller. It had no production caller at all — only its
own ten tests — when the context preview (CP4) needed the same observation from
`apps/desktop-extension`.

That left three ways to give the extension the state:

1. **Borrow across the app boundary** — a relative import from the extension into
   `apps/local-agent-bridge/src/`, with a project reference to match. It preserves one producer.
   It also makes one deployable's build depend on another's sources, which has no precedent in this
   repository: every cross-app edge here goes through a `packages/*` module or the wire.
2. **Ask the bridge over IPC** — a new command on the NDJSON surface, answered by the canonical
   producer. The bridge frame limit is 64 KiB (`BRIDGE_MAX_MESSAGE_BYTES`), and the state carries one
   sha256 per tracked file: a repository with a few thousand tracked files overflows the frame
   before the payload is even serialized. A path-scoped variant would change the producer's contract
   and still leave the extension — which is the editor, and already reads the checkout itself
   through `index-core`'s git port — asking another process for facts it can observe directly.
3. **Write a second producer in the extension** — the cheapest to type and the most expensive to
   own: two implementations of one fact drift, and the drift is silent. The freshness verdict a
   person is shown would depend on which producer ran.

## Decision

**The producer moves to the package that owns both the type and its only consumer.**
`collectLocalWorkspaceState` now lives in `packages/memory-core` (`src/workspace-state.ts`), beside
`LocalWorkspaceState` and `createAnchorResolver` in `src/freshness.ts`. An app that needs the state
imports it from `@codehaven/memory-core`; a second producer is a defect, not a variant. The bridge's
declared dependency on `memory-core` is removed with the module — the repo does not install a
package ahead of its consumer (decision 15, the outbox's claim protocol, is the same rule).

The module carries its own private git runner, for the same reason `index-core/src/git.ts` carries
one: the questions this module asks git are its own, and a shared runner would be a package built
for fifteen lines. Its ten tests — real throwaway repositories, real git — moved with it verbatim.

## Consequences

- The extension depends on `@codehaven/memory-core` for the resolver (P3c) and now also for the
  producer; no new package edge is created, because the dependency already existed.
- The bridge keeps `commands/git.ts` for `git.status` and `git.identity`; the moved module no longer
  shares its runner, which is the one duplication this decision accepts.
- The state is observed per run, not cached: freshness is a claim about *now*, and a cached
  observation would answer a question about an earlier instant.
- What this does not make possible: observing a checkout without git (`git_unavailable` is still a
  reportable failure), and symbol freshness — `symbolHashes` stays deliberately absent, and a symbol
  anchor resolves `unresolvable` rather than guessing.
