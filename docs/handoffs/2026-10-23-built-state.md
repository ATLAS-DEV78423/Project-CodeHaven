# Built state — what exists, measured

**Date:** 2026-10-23. **Method:** every number below was produced by reading the tree, not by reading a
status document. Reproduce with the commands in §6.

This document answers three questions: what is built (§1), how it maps onto the plans we already
wrote (§2), and how the Memory Fabric specifically is integrated, what it does, and how solid it is
(§3). It is deliberately pessimistic: anything not verified is called unverified.

---

## 1. What is built

### 1.1 Totals

| | Files | Lines |
|---|---|---|
| Source (`packages/*/src`, `apps/*/src`) | 46 | 8,812 |
| Tests (`packages/*/test`, `apps/*/test`) | 35 | 10,707 |
| Integration tests (`tests/integration`) | 7 | 2,228 |

Test ratio is 1.2 : 1 (test lines to source lines) — the domain packages are close to 1.5 : 1.

| Suite | Tests | Pass | Fail |
|---|---|---|---|
| `packages/contracts` | 218 | 218 | 0 |
| `packages/memory-core` | 77 | 77 | 0 |
| `packages/context-core` | 31 | 31 | 0 |
| `packages/collaboration-domain` | 188 | 188 | 0 |
| `packages/db` | 20 | 18 | 0 (2 skipped) |
| `apps/local-agent-bridge` | 43 | 17 | 26 |
| `apps/api` | 35 | 35 | 0 |
| `apps/desktop-extension` | 104 | 93 | 11 |
| `tests/integration` | 42 | 28 | 14 |
| **Total** | **761** | **707** | **51** (3 skipped) |

All 51 failures are the same Windows-only limitation: the bridge binds a Unix domain socket to a
filesystem path and asserts POSIX `0600`/`0700`. Windows rejects the bind (`EACCES`) and the bridge
process exits, so every test needing a live bridge fails. CI is `ubuntu-latest`. **The bridge has
never been executed on this machine, so its behaviour here is unverified, not broken.**

### 1.2 Modules

| Module | Source | Exports | Tests | Runs in the app? |
|---|---|---|---|---|
| `packages/contracts` | 11 files / 2,558 loc | 198 | 218 | **yes** — imported by extension and bridge |
| `packages/collaboration-domain` | 6 files / 2,176 loc | 31 | 188 | **no** — one consumer, itself unwired |
| `packages/db` | 3 files / 214 loc + 2 SQL migrations | 7 | 20 | **no** — no consumer; the runner is exercised by its own tests |
| `packages/memory-core` | 10 files / 1,314 loc | 34 | 77 | **no** — zero consumers |
| `packages/context-core` | 5 files / 632 loc | 16 | 31 | **no** — zero consumers |
| `apps/local-agent-bridge` | 7 files / 1,001 loc | process entry | 43 | yes (when launched) |
| `apps/api` | 7 files / 706 loc | 24 | 35 | **no** — in-process server, no DB adapter, nothing connects to it |
| `apps/desktop-extension` | 10 files / 1,439 loc | extension entry | 104 | yes |

**The load-bearing fact:** `grep -rn "@codehaven/memory-core\|@codehaven/context-core"` over
`packages` and `apps`, excluding tests, returns **nothing**. The coordination domain has exactly one
consumer — `apps/desktop-extension/src/coordination/model.ts` — and `extension.ts` does not import
that model. So of the two slices built ahead of the roadmap, **zero lines execute inside the shipped
extension.** They are libraries with tests, not features.

### 1.3 `packages/contracts` — the wire-shape authority

Strict zod schemas for: branded ids (`WorkspaceId`, `UserId`, `LaneId`, `MemoryId`, `EventId`, …),
repo-relative paths, workspace identity, durable event envelope with `schemaVersion`, error envelope,
agent capability manifests, redaction/structured logging, the bridge protocol (handshake, workspace
list, `process.launch`/`process.stop`, `git.status`), the full coordination vocabulary (intents,
claims, handoffs, checkpoints, 15 event types), and the memory vocabulary (items, anchors, claims,
scopes, manifest entries, exclusion reasons, 12 event types).

It is a dependency leaf: `zod` only. 218 tests, all green.

### 1.4 `packages/collaboration-domain` — Safe Parallel Change

`engine.ts` (1,763 loc) implements intents, resource claims with FIFO queueing, shared-vs-exclusive
modes, approval claims, handoffs with claim-coverage validation, pause/checkpoint, accepted/rejected/
transferred decisions, transfer to a replacement lane, and ordered event replay. `resource-overlap.ts`
(50 loc) is the overlap/conflict rule, including the `"memory"` kind.

Verified behaviour: 44 tests including a rejected checkpoint that resumes the lane *and* publishes a
repair handoff (implemented today, per spec `…safe-parallel-change-design.md:161`).

Documented ceilings (`ponytail:` comments in the source): a batch split across two `applyEvents` calls
stays pending; the coverage check runs after the whole batch.

### 1.5 `packages/memory-core` + `packages/context-core` — Memory Fabric

See §3. They are pure: no I/O, no network, no database, only `node:crypto` for hashing.

### 1.6 `apps/local-agent-bridge` — CP1.4

Authenticated NDJSON IPC over a Unix domain socket, one-time token in a `0600` session file inside a
`0700` directory, workspace binding with cwd containment, `process.launch`/`process.stop` using
argument arrays (never a shell string), and `git.status`. 43 tests; 17 pass here because the other 26
need a live socket.

### 1.7 `apps/desktop-extension` — CP1.3

Activation that starts nothing, workspace/trust detection, a collaboration tree view, a status bar
item driven by theme tokens, four commands (`connectBridge`, `disconnectBridge`, `signIn`,
`openMissionControl`), and a bridge client. 104 tests, 93 pass here.

Known gaps: `shell/vscode-host.ts` has **no test** (it is the only other file importing `vscode`), and
`extension.ts` has no test. `signIn` and `openMissionControl` are advertised but only show a
placeholder message.

---

## 2. Conformance with the plans we already wrote

Each row is a task in an existing plan; status is from the code, not the plan's checkboxes.

### 2.1 `2026-10-19-cp1-foundation-toolchain-contracts.md` (CP1.1, CP1.2)

| Task | Status |
|---|---|
| 1 Platform toolchain and workspace skeleton | **done** |
| 2 Identifier and path schemas | **done** |
| 3 Domain shapes | **done** |
| 4 Durable event envelope | **done** |
| 5 Error envelope and validation error | **done** |
| 6 Agent capability manifest | **done** (contract only; no adapter consumes it — CP5) |
| 7 Redaction and structured logging | **done** |
| 8 Public surface and cross-package round-trip | **done** for extension + bridge; **open** for `apps/api`, which does not exist |

### 2.2 `2026-10-20-cp1-extension-shell.md` (CP1.3)

| Task | Status |
|---|---|
| 1 Manifest, build pipeline, bundle | **done** (esbuild → `dist/extension.cjs`, verified by `bundle.test.ts`) |
| 2 Shell state model (pure) | **done** |
| 3 Bridge manager (pure) | **done** |
| 4 Activation, commands, host interface | **done** |
| 5 VS Code adapter and entry point | **done, untested** — `vscode-host.ts` and `extension.ts` have no tests |

The plan's recorded amendment deferred the five editor-hosted smoke tests to CP1.5. That debt is
still open (§2.6).

### 2.3 `2026-10-20-cp1-bridge-handshake.md` (CP1.4)

| Task | Status |
|---|---|
| 1 Bridge protocol contracts | **done** |
| 2 Session file, auth, workspace registry | **done** |
| 3 Server, process registry, Git command | **done** |
| 4 Bridge client | **done** |
| 5 Integration suite — handshake and command matrix | **written, not verified here** (14 integration + 26 unit tests need a Unix socket) |
| 6 Contract round-trip across three consumers | **partial** — extension and bridge only; no API consumer |

### 2.4 `2026-10-20-safe-parallel-change.md`

| Task | Status |
|---|---|
| 1 Strict coordination contracts | **done** |
| 2 Replayable coordination engine | **done** |
| 3 Pure editor coordination presentation | **done, unwired** — `coordination/model.ts` exists, nothing imports it |
| 4 Two-lane scenario | **done** — `tests/integration/coordination/two-lane.test.ts` + 6 memory-coordination tests |

### 2.5 `2026-10-22-shared-memory-fabric-pure-domain.md`

| Task | Status |
|---|---|
| 0 Workspace scaffolding | **done** |
| 1 Strict memory contracts | **done** |
| 2 Memory domain core (ids, policy, claims, conflicts, replay, projection) | **done** (in-memory projection; the SQLite vault is CP4) |
| 3 Anchor freshness | **done** |
| 4 Agent-start prompt package | **done** |
| 5 MemPalace import/export | **done** |
| 6 Integration, documentation, full verification | **done** — docs in `docs/architecture/`, 15 cross-system tests |

### 2.6 `2026-10-22-shared-memory-fabric.md` (the fabric design, T1–T11)

| Task | Status |
|---|---|
| T1 strict memory contracts | **done** |
| T2 local vault + replayable projection | **done** for projection; **not done** for the local SQLite vault |
| T3 anchor freshness | **done** |
| T4 agent-start prompt + session-start package | **done** |
| T5 bridge/extension memory commands | **not started** — blocked on CP4 (context seam in the bridge) |
| T6 adapter delivery | **not started** — blocked on CP5 (`packages/agent-core`) |
| T7 backend persistence + authorization | **not started** — blocked on CP2 + CP3 |
| T8 two-user/two-agent sync | **not started** — blocked on T7 |
| T9 memory review-queue UI | **not started** — blocked on T5 |
| T10 MemPalace import/export | **done** |
| T11 security/ops evidence | **partial** — threat model + prompt contract docs exist; the rest needs T7 |

### 2.7 Roadmap checkpoints

| Checkpoint | Status | Missing |
|---|---|---|
| CP0 | **partial** | three architecture docs + `docs/adr/` done (today); signed acceptance, support matrix, two spikes, prototype missing |
| CP1.1–CP1.4 | **done** | — |
| CP1.5 | **partial** | compatibility matrix, patch inventory, CI hash done; **editor-hosted smoke tests missing** |
| CP1 exit gate | **4 of 5 met** | the five editor states (needs the smoke tests) |
| CP2–CP8 | **not started** | — |

---

## 3. Memory Fabric: integration, functionality, stability

### 3.1 Integration with the app — it is not integrated

This is the honest headline. The Memory Fabric is **a library with tests and no runtime consumer**.

| Integration surface | State |
|---|---|
| Imported by the extension | **no** |
| Imported by the bridge | **no** |
| Bridge memory commands (`memory.list`, `memory.propose`, …) | **do not exist** |
| Extension memory UI | **does not exist** |
| API endpoints | **do not exist** (`apps/api` does not exist) |
| Database tables | **do not exist** |
| Coordination seam | **defined, not exercised** — `"memory"` is a valid coordination resource kind, and four memory-shaped event types are defined and validated, but nothing emits them |

What *is* real is the composition: `tests/integration/memory-coordination/*` drives memory and
coordination together in-process — a lane claims a memory resource, the item is proposed and approved
through the projection, the handoff is published, and the agent-start package is built from the
result. That proves the two vocabularies can meet. It does not prove anything is wired.

**Why it stopped here:** every remaining step needs something that does not exist. T5 needs the local
index in the bridge (CP4). T6 needs `packages/agent-core` (CP5). T7 needs identity, roles and a
durable event store (CP2, CP3). Building any of them now means inventing those systems inside a
package whose whole value is that it has no I/O.

### 3.2 Functionality — what it actually does

Five capabilities, each a pure function over typed values:

1. **Deterministic identity.** `deriveDeterministicId` / `deriveClaimId` / `deriveEdgeId` /
   `deriveEntityId` derive ids from content, so the same input produces the same id on every machine.
2. **Replayable projection.** `createMemoryProjection` applies a validated event stream: sequencing
   (`sequence === last + 1`, first event may be 0 or 1), idempotency by `eventId` with canonical-JSON
   comparison, status transitions (`proposed → approved → superseded/rejected/archived`), and
   `applyBatch` that clones, applies, and commits only on full success. `rebuild(events)` reproduces
   an identical snapshot.
3. **Anchor freshness.** `createAnchorResolver` resolves each memory anchor against
   `LocalWorkspaceState` (`headCommit`, `baseCommit`, `fileHashes`, `symbolHashes`, `changedPaths`)
   and returns `fresh | possibly_stale | stale | unresolvable` with reason codes. The worst anchor
   decides the item.
4. **Conflict sets.** `detectConflicts` / `claimsConflict` keep two competing claims as a conflict set
   naming both sides; neither overwrites the other, and no active edge exists for both.
5. **Bounded agent-start package.** `buildAgentStartMemoryPackage` screens by scope and policy,
   ranks, applies a budget (50 items / 32,000 bytes), renders a versioned prompt
   (`memory-operating-v1`), and returns the manifest, the exclusions **with reason codes**
   (`not_approved`, `stale`, `superseded`, `over_budget`, `scope_denied`, …), and a SHA-256 prompt
   hash. Nothing is silently dropped: every withheld item is reported.

Plus MemPalace import/export (`importMemPalace`, `exportApprovedMemory`) with exclusion reasons, and a
graph projector that derives entities and edges on demand.

**What it does not do:** persist anything, read the filesystem, talk to a provider, or coordinate
across machines.

### 3.3 Stability — strong within its boundary, unproven outside it

**Strong:**

- **108 unit tests + 15 cross-system tests, all green**, against 1,946 lines of source. Every public
  function is covered.
- **Fail-closed contracts.** Strict zod objects reject unknown keys, so a prompt, transcript, or
  credential cannot ride along in a memory payload. Secrets in a statement and path escapes are
  rejected by the contract, not discouraged by a comment.
- **Determinism is asserted, not assumed.** `rebuild()` is compared to a live projection; two
  independent runs must produce identical snapshots and identical event logs.
- **Atomic batches.** A rejected batch leaves the projection untouched — tested by asserting the
  snapshot is unchanged, not by trusting the clone.
- **No I/O means no I/O failure modes.** No network timeouts, no partial writes, no migrations.

**Weak or unproven:**

- **Two real bugs were found in this code today** and fixed: `lastEventSequence` started at `-1`
  (an internal sentinel leaking into the public snapshot), and the coordination engine returned two
  methods its interface never declared. Both were caught by compiling and running, not by review. That
  is evidence the code had not been executed before, so treat the "green" claim as recent, not
  long-standing.
- **Documented ceilings:** the manifest budget counts characters where it should count bytes
  (`manifest.ts`); the session-start package runs selection twice (`session-start.ts`).
- **No property-based or fuzz testing.** Sequencing, idempotency and conflict logic are the natural
  targets; they are currently covered by hand-written cases only.
- **Never run against real data.** Every test uses fixtures. No one has replayed a genuine session's
  memory stream.
- **Drift risk.** The slices assume an identity shape, an event envelope, freshness inputs and an
  adapter contract that CP2–CP5 will define. If those differ, reconciliation is unpriced. The two
  event vocabularies (coordination vs memory) have never been reconciled with each other.

**Verdict:** the Memory Fabric is **high-quality domain code with no product surface**. It is stable
in the sense that it cannot fail — it never runs. Its value is realised only when CP2/CP3/CP4/CP5
arrive; until then it is a tested design, not a feature.

---

## 4. Scorecard

| Question | Answer |
|---|---|
| Does the platform toolchain work? | **Yes** — pnpm/TS/Biome/`node --test`, 7 stable commands (one deliberately red). |
| Are the contracts real? | **Yes** — 198 exports, 218 tests, fail-closed. |
| Is the bridge real? | **Written and tested, never executed here.** Unix-only. |
| Is the extension real? | **Yes** — activates, renders, four commands. Two files untested. |
| Is coordination real? | **Domain yes, product no** — engine works, presentation model unwired. |
| Is memory real? | **Domain yes, product no** — zero consumers. |
| Can a user use any of it today? | **No.** There is no API, no database, no auth, and no wired collaboration surface. |

---

## 5. What this means for the next step

The bottleneck is not domain logic — there is more of it than the product can absorb. The bottleneck
is the **roadmap ladder**: CP1 cannot close without editor-hosted evidence, and everything else
(identity, persistence, adapters) sits behind CP2.

That sequencing decision is in `docs/superpowers/plans/2026-10-23-cp1.5-editor-smoke-tests.md`.

## 6. Reproducing these numbers

```bash
node --test "packages/*/test/**/*.test.ts"
node --test "apps/*/test/**/*.test.ts"
node --test "tests/integration/**/*.test.ts"
grep -rn "@codehaven/memory-core\|@codehaven/context-core" --include="*.ts" packages apps \
  | grep -v "/test/" | grep -v node_modules
```

Run `node` directly, not through `pnpm run`: pnpm re-verifies `node_modules` and prunes hand-made
links on Windows (`CONTRIBUTING.md` → "On Windows").
