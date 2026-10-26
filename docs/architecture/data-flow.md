# Data flow — one change, end to end

**Status:** 2026-10-23. This document traces a single change from an editor action to a published
Git snapshot, and says what crosses each trust boundary on the way. It is the data-flow artifact
required by CP0.1 (roadmap §5, CP0.1).

**How to read the status column.** `impl` means the behaviour exists in this working tree and is
covered by tests. `design` means it is specified in the roadmap or an architecture document and
**no code implements it yet**. There is no third category; a stage that is half-built is marked
`design` and the implemented half is named separately.

## 1. Topology (roadmap §2.1)

```text
desktop A                                          desktop B
┌───────────────────────────────┐                  ┌───────────────────────────────┐
│ editor + first-party extension│                  │ editor + first-party extension│
│   │ local IPC (NDJSON)        │                  │                               │
│   ▼                           │                  │                               │
│ local agent bridge ── argv ──► agent lane in a session worktree                  │
│ local SQLite index            │                  │                               │
└──────────┬────────────────────┘                  └──────────┬────────────────────┘
           │ metadata only, HTTPS + authenticated realtime     │
           └───────────────────────┬───────────────────────────┘
                                   ▼
                 platform monolith ──► PostgreSQL / realtime channels
                                   ▲
                                   │ Git refs and blobs (desktop ↔ host, never via platform)
                                   ▼
                            user-selected Git host
```

## 2. The spine: one change, stage by stage

| # | Stage | Where it happens | What moves | Status | Source |
|---|---|---|---|---|---|
| 1 | User acts | Editor command or file edit | A command id, a workspace id | impl (7 commands: connect/disconnect the bridge, sign in/out, Mission Control, context preview, context-exclusion toggle) | `apps/desktop-extension/src/shell/commands.ts:8`; roadmap CP1.3 |
| 2 | Extension authenticates to the bridge | Extension → local bridge | `handshake` frame: token, protocol version, client version | impl | `packages/contracts/src/bridge.ts:47`; `server.ts:155` |
| 3 | Bridge answers with its bound workspaces | Bridge → extension | `handshake` result: protocol version, bridge version, workspace list | impl | `server.ts:164`; `bridge.ts:56` |
| 4 | User starts an agent for a lane | Extension → bridge → OS | `process.launch`: a declared `env`, and the approved command (`executable`, argv array, cwd) — the command exists only inside the approval | impl for launch, including the closed environment allowlist; **design** for the lane worktree and its creation | `server.ts:182`; `bridge.ts:44`; roadmap CP5.4, CP6.1 |
| 5 | Agent edits files in its worktree | Local filesystem | File bytes — local only | **design** (no adapter exists; CP5) | roadmap CP5.1, CP5.2 |
| 6 | Local index notices the change | Local SQLite | Paths, hashes, symbols | **design** | roadmap CP4.1, CP4.2 |
| 7 | Context and memory are assembled for the next agent start | Local, pure functions | Memory items, freshness verdicts, prompt package — in memory only | impl as pure domain; **design** as a bridge command | `docs/architecture/shared-memory-fabric.md` §2–§4; T5 deferred |
| 8 | User publishes a snapshot | Local Git, then Git host | Local commit/tree against base `B`; ref pushed to the host | **design** | roadmap CP6.2, CP6.3 |
| 9 | Platform records the publish | Platform API → Postgres → realtime | `snapshot.published` **metadata** only: lane, author, device, session, ref, commit, tree, idempotency token | **design** | roadmap CP6.3 |
| 10 | Peer reviews and applies | Peer desktop ↔ Git host, peer desktop ↔ platform | Peer fetches the ref **from the Git host**, reads metadata from the platform, merges against the common base locally | **design** | roadmap CP6.4 |

**What reaches the platform, in total:** stages 9 and 10, and nothing earlier. Stages 1–8 produce
no platform traffic. That is the whole point of the boundary (roadmap §1.3, §2.2).

## 3. Boundary crossings

| Boundary | Crosses | Direction | Form | Authenticated | Status |
|---|---|---|---|---|---|
| Editor ↔ local bridge | Commands and results | both | NDJSON line frames, ≤ 64 KiB each | Per-run token from the bridge's `session.json`; connection unauthenticated until `handshake` succeeds | impl (`bridge.ts:10`, `server.ts:148`) |
| Bridge ↔ agent process | Executable, argv, cwd, declared environment, pid, exit code, signal | both | Argument array, never a shell string; stdio pipes; an explicit `env` — nothing inherited | OS user plus the approval, which names the exact command | impl (`bridge.ts:44`, `server.ts:182`) |
| **Desktop ↔ Git host** | **Refs, commits, trees, blobs — the source itself** | **both, direct** | **Git protocol** | **The user's Git credential. The platform is not a party and holds no credential** | **design** (`git.status` is the only Git command implemented) |
| **Desktop → platform** | **Workspace, session, plan, comment, memory, activity, snapshot and Git *metadata*** | **up** | **Typed JSON over HTTPS** | **Device token (CP2.2), workspace-scoped authorization (CP2.3)** | **design** |
| Platform → desktop | The same records, plus realtime fan-out | down | Sequenced durable events; ephemeral presence frames | Same token; subscription re-checked on revocation | design (CP3.3, CP3.4) |
| **Desktop → platform: repository source** | **Nothing, by default** | **never** | **—** | **—** | **Invariant, not a feature** (roadmap §1.3, §2.2) |
| **Desktop → platform: transcripts, prompts, shell output, credentials** | **Nothing** | **never** | **—** | **—** | **Invariant** (roadmap §1.4, §2.2) |
| Platform ↔ PostgreSQL | All durable team state | both | SQL | Service credential, server-side only | design (CP2.1) |
| Platform → realtime channel | Presence, active file, transient agent state | both | Ephemeral frames with TTL | Channel authorization at subscribe time | design (CP3.4) |

Two rows are load-bearing and must not weaken: source moves desktop ↔ Git host directly, and
metadata is the only thing the platform ever receives.

## 4. State authority (roadmap §2.2)

| State | Authority | Where | Owned or derived |
|---|---|---|---|
| Source history, worktree contents, published snapshots | Local Git and the selected Git host | Desktop and host | Owned |
| Search and symbol index | Participant's local SQLite cache | Desktop | Derived from the worktree; rebuildable |
| Memory events and the memory projection | Local event stream (today: in-memory projection) | Desktop | Owned as events; items/claims derived by replay |
| Memory graph (entities, edges) | Nothing — computed on every `snapshot()` call | Desktop | **Derived only; never persisted, never authority** (`shared-memory-fabric.md` §2) |
| Coordination intents, claims, handoffs, checkpoints | `collaboration-domain` event stream | Desktop (pure domain today) | Owned as events; state derived by replay |
| Workspace, session, plan, comment, snapshot metadata, activity log | PostgreSQL | Platform | Owned |
| Presence, active file, transient agent state | Authenticated ephemeral channel with TTL | Platform | Derived and disposable |
| Agent credentials, provider transcripts | OS keychain / provider storage | Desktop | Owned, outside this system |

**The graph rule.** Graph edges are a rebuildable projection of items and claims and are never the
authority. `rebuild(events)` must reproduce an identical snapshot; if an edge disagrees with the
event log, the event log wins (`shared-memory-fabric.md` §2, §5).

**The seam.** A memory item is claimable as a coordination resource of `kind: "memory"`, keyed by
memory id, and overlaps only on an identical key (`memory-coordination-integration.md`). Nothing
emits the four memory-shaped coordination events yet; the caller composes the two systems.

## 5. The memory flow (local, and pure)

| Step | What happens | Where | Status |
|---|---|---|---|
| Event | A `memory.*` event is validated against the strict envelope and payload schemas | Desktop, `packages/contracts/src/memory-events.ts` | impl |
| Sequencing | `sequence` must equal `last + 1`; a gap or an out-of-order event is rejected without mutating state; a duplicate `eventId` with identical content is ignored | Desktop, `packages/memory-core/src/replay.ts` | impl |
| Projection | Items, claims, conflicts, applied log are updated; nothing is overwritten, conflicts name both sides | Desktop, `replay.ts`, `conflicts.ts` | impl |
| Graph | Entities and edges are projected from items and claims on demand | Desktop, `graph-projector.ts` | impl (never persisted) |
| Freshness | Anchors are resolved against `LocalWorkspaceState` (`headCommit`, `fileHashes`, `changedPaths`); the worst anchor verdict decides the item | Desktop, `packages/memory-core/src/freshness.ts` | impl |
| Selection and prompt package | Scope screen, ranking, budget, and the agent-start package are built | Desktop, `packages/context-core/src/memory-context.ts`, `session-start.ts` | impl |
| Delivery to the agent | The package is handed to a provider adapter | Desktop, bridge | **design** (T5 blocked on the CP4 context seam; T6 on CP5) |
| Platform persistence | Durable store, authorization, two-user sync | Platform | **design** (T7 blocked on CP2 and CP3; T8 on T7) |

In the current code this flow is entirely local and pure: no network, database, filesystem, or Git
access, only `node:crypto` hashing (`shared-memory-fabric.md` header). There is no platform table,
route, or authorization check for memory, and none should be inferred from the presence of the
event contracts.

## 6. Failure and recovery

| Condition | Preserved | What the user sees | Status |
|---|---|---|---|
| Offline | The editor, the worktree, the local index, and unsent metadata | Normal editing; collaboration surfaces read as offline | shell states impl (CP1.3); queue and replay design (CP3.3) |
| Reconnecting | The last applied event sequence | Missed events replayed from the cursor, duplicates dropped | design (CP3.3) |
| Bridge death | The worktree and index on disk; the recovery journal | Bridge reported as unavailable with a reconnect action; launched processes are terminated with the server (`server.ts:361`) | impl for termination and status; journal design (CP6.1) |
| Provider failure | The lane worktree and any partial edits | Lane shows `failed`; unsupported actions show as unavailable, never as silent success | design (CP5.1) |
| Interrupted Git operation | The local snapshot and a journal entry; a rejected push never deletes the local snapshot | A named repair state, not a false success | design (CP6.3, CP6.5) |

## 7. What exists today, and what does not

| Part of this flow | Checkpoint | Status |
|---|---|---|
| Workspace toolchain and stable commands | CP1.1 | impl |
| Versioned contracts: bridge frames, event envelope, memory records | CP1.2 | impl |
| Extension shell: activation, trust, status, empty/offline states, four commands | CP1.3 | impl |
| Bridge handshake, workspace binding, `process.launch/stop`, `git.status` | CP1.4 | impl |
| Editor seam, CI artifact, editor-hosted smoke tests | CP1.5 | not started |
| Identity, workspaces, invites, authorization | CP2 | design only |
| Session, plan, activity, presence, comments | CP3 | design only |
| SQLite index, retrieval, context assembly | CP4 | design only |
| Agent adapters and lane lifecycle | CP5 | design only |
| Worktrees, snapshots, publish, review, apply, merge | CP6 | design only |

The platform monolith, PostgreSQL schema, realtime channels, and Git host adapter described above
do not exist in this repository. They are the design that CP2–CP6 implement. Nothing in this
document should be read as evidence that the platform has been built (roadmap §3, CP1 exit gate).
