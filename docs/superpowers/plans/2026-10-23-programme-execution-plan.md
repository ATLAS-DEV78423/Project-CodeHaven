# Programme Execution Plan — from CP1 to a working memory-integrated loop

> **For agentic workers:** execute this plan wave by wave. Each task is independently dispatchable to
> a fresh subagent. Use superpowers:subagent-driven-development for execution and keep the ponytail
> skill active (shortest correct diff, no scaffolding for later, no unrequested abstraction).

**Goal:** reach the first usable MVP loop — two people invite each other, share a session, run local
agent lanes, and share **freshness-aware memory** they can see, review and trust — without the backend
ever receiving repository source.

**Why this document exists:** five plans already exist, each correct in isolation, and none of them
says what order the work happens in or where memory actually lands. This is the programme: the
dependency graph, the waves, and the small tasks inside them.

**Sources this plan argues from** (all in `references and planning/` unless noted):

- `development-roadmap-and-checkpoints.md` — checkpoints, exit gates, §4.1 checkpoint rules
- `implementation-plan.md` — phase task lists, "Definition of the first usable MVP"
- `backend-blueprint.md` — §4 data model, §6 API surface, §9 implementation sequence
- `architecture-blueprint.md` — module boundaries, locked decisions
- `frontend-design-guide.md` — §5 screens (A–H), §6 state language
- `docs/handoffs/2026-10-23-built-state.md` — what actually exists, measured
- `docs/architecture/memory-coordination-integration.md` — the one seam that exists today

---

## 1. Where we start

| | State |
|---|---|
| CP1.1–CP1.4 | done, 4 of 5 exit-gate criteria met |
| CP1.5 | matrix, patch inventory, CI hash done; editor smoke tests planned, not executed |
| CP0 | architecture docs + ADRs done; signed acceptance, spikes, prototype missing |
| CP2–CP8 | not started |
| Memory Fabric | pure domain complete, **zero runtime consumers** |
| Coordination | pure domain complete, presentation model **unwired** |

**Progress (2026-10-23, after two waves):**

| Task | State | Evidence |
|---|---|---|
| E0.1 extension identity | **done** | id is `codehaven.desktop-extension`; `manifest.test.ts` pins it |
| E0.2 smoke harness | **written, never executed** | `tests/e2e/extension-shell/*`; no display on the dev machine, so CI is the first run |
| E0.3–E0.5 states + CI | **written, never executed** | four states covered; CI runs them under xvfb with a cached editor download |
| E1.1–E1.5 persistence | **done** except the two Postgres-gated tests, which skip without `DATABASE_URL` | `packages/db`, 20 tests (18 pass, 2 skip) |
| E2.1–E2.4 authorization | **done** | `identity/*`, 144 tests; `collaboration-domain` at 188 |
| E3.1–E3.5 auth + API | **done against ports** | `apps/api`, 35 tests; sign-in still takes identity from the body (provider is E3.6+) |
| E3.6 Postgres adapter | **done, never run against a database** | `src/adapters/postgres.ts`, all statements parameterized; refresh CAS closed; 6 tests gate on `DATABASE_URL` |
| E6.4 `LocalWorkspaceState` | **done** | `src/workspace-state.ts`, 10 tests against real git repos |
| E4.1–E4.3 invitations | **done** | `apps/api/src/invitations.ts`, 7 routes; 44 new tests; atomic accept in the port |
| E5.1–E5.7 sessions/lanes | **slice 1 implemented; E5.7 not started** | `session.ts`/`lanes.ts`/`context-package.ts`/`delivery.ts` + the acceptance run; 272 package tests |
| E6.1–E6.3, E6.5, E7–E9 | **not started** | — |

The bottleneck is not domain logic — there is more of it than the product can absorb. The bottleneck
is the ladder: identity → session → index → adapter → memory delivery → UI.

---

## 2. Dependency graph

```
                    ┌──────────────────────────────────────────┐
                    │ E0  close CP1 (editor evidence)          │  ← unblocks CP1 exit gate
                    └───────────────┬──────────────────────────┘
                                    │ (independent of everything below)
   ┌────────────────────────────────┴────────────────────────────────┐
   ▼                                                                 ▼
┌──────────────────────────┐                          ┌──────────────────────────┐
│ E1  identity/workspace   │                          │ E2  authorization matrix │
│     persistence (CP2.1)  │                          │     (CP2.3, pure domain) │
└───────────┬──────────────┘                          └───────────┬──────────────┘
            │              ┌──────────────────────────┐          │
            └─────────────►│ E3  auth + API (CP2.2)   │◄─────────┘
                           └───────────┬──────────────┘
                                       ▼
                           ┌──────────────────────────┐
                           │ E4  invitations (CP2.4)  │
                           └───────────┬──────────────┘
                                       ▼
                           ┌──────────────────────────┐
                           │ E5  session/lanes/       │
                           │     activity (CP3)       │
                           └───────────┬──────────────┘
                    ┌──────────────────┴──────────────────┐
                    ▼                                     ▼
      ┌──────────────────────────┐          ┌──────────────────────────┐
      │ E6  local index +        │          │ E7  adapters (CP5)       │
      │     context (CP4)        │          │                          │
      └───────────┬──────────────┘          └───────────┬──────────────┘
                  └──────────────────┬──────────────────┘
                                     ▼
                     ┌──────────────────────────────────┐
                     │ E8  memory integration (T5/T6/T7)│
                     └───────────────┬──────────────────┘
                                     ▼
                     ┌──────────────────────────────────┐
                     │ E9  memory user flow (§5 G)      │
                     └──────────────────────────────────┘
```

**Parallelism.** E1 and E2 have no dependency on each other and no shared files: E1 owns
`packages/db/**`, E2 owns `packages/collaboration-domain/src/identity/**` and adds a contracts
vocabulary. They are the first genuinely parallel pair. E6 and E7 are the second (index in the bridge
vs. adapter packages). Everything else is sequential because each wave consumes the previous wave's
interfaces.

---

## 3. Waves, tasks, and gates

Sizes: **S** = one file or one small edit, **M** = one module with its tests, **L** = a package.
Every task is dispatchable on its own and ends with a test that fails without it.

### Wave E0 — Close CP1 (editor evidence)

Plan already written: `docs/superpowers/plans/2026-10-23-cp1.5-editor-smoke-tests.md`.

| Task | Title | Size | Depends |
|---|---|---|---|
| E0.1 | Give the extension a valid VS Code name and id | S | — |
| E0.2 | Smoke harness + normal-workspace activation | M | E0.1 |
| E0.3 | Empty-window and multi-root states | S | E0.2 |
| E0.4 | Offline state; record the untrusted limitation | S | E0.2 |
| E0.5 | CI runs the smoke tests under xvfb | S | E0.2 |

**Gate:** `pnpm test:e2e` launches VS Code and passes; the five editor states have evidence (four
hosted, one unit + manual); CP1's exit gate has all five criteria met.

### Wave E1 — Identity and workspace persistence (CP2.1)

| Task | Title | Size | Depends |
|---|---|---|---|
| E1.1 | `packages/db` scaffold: plain-SQL migration runner, `schema_migrations`, ordering, idempotent re-run | M | — |
| E1.2 | Migration: `users`, `devices`, `workspaces`, `memberships` | M | E1.1 |
| E1.3 | Migration: `repository_links`, `invitations`, `audit_events` | M | E1.1 |
| E1.4 | Constraint tests: FK violations, duplicate membership, cross-workspace reference, `workspace_id` on every owned table | M | E1.2, E1.3 |
| E1.5 | Disposable test database harness (Docker `postgres:16`, `DATABASE_URL`, skip with a clear message when absent) | S | E1.1 |

**Gate:** migrations apply to an empty database and a disposable one; invalid FKs, duplicate
memberships and cross-workspace references fail; `pnpm test` covers it.

**Ruled:** real PostgreSQL, not an embedded substitute. Docker is available locally and CI uses a
`postgres:16` service container. Cost if wrong: slower local test loop.

### Wave E2 — Authorization matrix (CP2.3, pure domain)

| Task | Title | Size | Depends |
|---|---|---|---|
| E2.1 | `authorize(actor, action, resource)` seam + `WorkspaceRole`/`Action`/`Resource` vocabulary in contracts, failing closed | M | — |
| E2.2 | Owner/Editor/Commenter/Viewer matrix over workspace, invite, member, session, plan, comment, **memory**, activity, snapshot | M | E2.1 |
| E2.3 | Table-driven tests: every action × every role, removed member, cross-workspace id | M | E2.2 |
| E2.4 | Memory-scope rules: which role may read/write `workspace_shared`, `session_shared`, `agent_private`, `user_private` | S | E2.2 |

**Gate:** only matrix-allowed outcomes succeed; unknown action or resource fails closed; E2.4 is the
rule the Memory Fabric will consume, so it lands here and not in E8.

### Wave E3 — Authentication and API (CP2.2)

| Task | Title | Size | Depends |
|---|---|---|---|
| E3.1 | `apps/api` scaffold + uniform error envelope (no resource-existence leaks) | M | E1, E2 |
| E3.2 | Access token issue / refresh / revoke behind a provider abstraction | M | E3.1 |
| E3.3 | Device sessions, sign-out, revoked-device behaviour | M | E3.2 |
| E3.4 | Authenticated middleware: workspace scoping + `authorize()` on every route | M | E3.3, E2.2 |
| E3.5 | Integration tests: sign-in, refresh, revoke, expired, invalid, cross-workspace | M | E3.4 |

**Gate:** the CP2.2 check — integration tests cover sign-in, refresh, device revocation, expired
token, invalid token, and sign-out from one device without exposing another's session.

### Wave E4 — Invitations (CP2.4)

| E4.1 | Invite domain: high-entropy token, hash-only storage, expiry, use limit, revoke state | M |
| E4.2 | Accept/revoke/regenerate flows with audit events and atomic acceptance | M |
| E4.3 | Rate limits and uniform failures for invalid/expired/revoked/exhausted | S |

**Gate:** owner invites a second account; the code is single-use, expires, is revocable, and is not
accepted by an unauthenticated user.

### Wave E5 — Session, plan, lanes, activity, realtime (CP3)

| E5.1 | Session lifecycle + membership, one base commit, session policy | M |
| E5.2 | Lane records owned by a participant, agent status, private/shared lane fields | M |
| E5.3 | Shared plan/steps with optimistic versions and audit history | M |
| E5.4 | Ordered durable activity events + transactional outbox; broadcast only after commit | M |
| E5.5 | Presence/active-file as expiring ephemeral state, distinct from durable activity | M |
| E5.6 | Client cursors: dedupe by event id, detect gaps, replay, bounded backoff | M |
| E5.7 | Mission Control surface: participants, lanes, plan, activity (no private transcript) | M |

**Gate:** two clients see session/plan/comment updates; disconnect/reconnect restores state; viewers
cannot mutate; duplicate/reordered/missing events are repaired by replay.

### Wave E6 — Local index and context (CP4)

| E6.1 | Ignore-aware repository scan into local SQLite; paths and hashes only | M |
| E6.2 | Incremental scan + watcher reconciliation | M |
| E6.3 | Lexical (FTS5) and symbolic retrieval, bounded excerpts | M |
| E6.4 | `LocalWorkspaceState` production in the bridge: `headCommit`, `fileHashes`, `changedPaths` — **this is the input the Memory Fabric's freshness resolver has been waiting for** | M |
| E6.5 | Context preview surface (design guide §5 E) | M |

**Gate:** the retrieval baseline is recorded; freshness has a real source in the bridge; no index
data leaves the machine.

### Wave E7 — Agent adapters (CP5)

| E7.1 | `packages/agent-core`: capability manifest contract, frozen | M |
| E7.2 | OpenCode adapter: start, events, send, stop, resume, approvals, disconnect recovery | L |
| E7.3 | Codex and Claude Code adapters with disclosed capability matrices | L |
| E7.4 | Fake provider for deterministic CI lanes | M |

**Gate:** an adapter declares only verified capabilities; undeclared capability is visibly
unavailable; a lane can be started, interrupted and resumed.

### Wave E8 — Memory integration (Fabric T5/T6/T7)

This is the wave the user's question is about. Each task names the thing it finally connects.

| Task | Title | Connects | Depends |
|---|---|---|---|
| E8.1 | Bridge memory commands: `memory.list`, `memory.propose`, `memory.approve`, `memory.refresh`, `memory.archive` | Extension ↔ Memory Fabric (Fabric T5) | E6.4, E2.4 |
| E8.2 | Deliver the agent-start package to a lane through the adapter | Memory → agent (Fabric T6) | E7.1, E8.1 |
| E8.3 | Durable memory events on the platform + workspace-scoped authorization | Memory → shared backend (Fabric T7) | E5.4, E3.4 |
| E8.4 | Two-user / two-agent synchronization | Shared memory across people (Fabric T8) | E8.3 |
| E8.5 | Memory conflict resolution across the two event vocabularies | Coordination ↔ Memory | E8.3 |

**Gate:** a memory item proposed in one client is visible to the other, approved by a human, excluded
from default context when stale, and delivered to a lane's agent prompt — with no source leaving the
machine.

### Wave E9 — Memory user flow (design guide §5 G)

| E9.1 | Memory view: content, author, source, timestamps, anchor, freshness per item | M |
| E9.2 | Stale state: warning label + excluded-from-context explanation + refresh/retire controls | M |
| E9.3 | Propose/approve actions — never silently promote conversation into canonical memory | M |
| E9.4 | Edit, refresh anchor, archive, "why is this included?" | M |
| E9.5 | Review queue for proposals (Fabric T9) | M |

**Gate:** every bullet in design guide §5 G is visible and operable; the "Memory stale" state in §6
behaves as specified.

---

## 4. The memory integration path, end to end

Today the fabric is a library with no consumer. It becomes a feature through exactly five
connections, in this order:

1. **Authorization (E2.4).** Who may read or write each memory scope. Pure, no infrastructure — lands
   first because everything else needs it.
2. **Freshness input (E6.4).** The bridge produces `LocalWorkspaceState` from the real worktree. Until
   this exists, `createAnchorResolver` has nothing real to resolve against.
3. **Exposure (E8.1).** Bridge commands let the extension list, propose, approve, refresh and archive.
   This is the first time memory crosses a process boundary.
4. **Delivery (E8.2).** The adapter hands the agent-start package to the running agent. This is the
   only place the prompt package is worth building.
5. **Sharing (E8.3–E8.4).** Durable events plus workspace authorization make memory shared between
   people, not just within one machine.

Anything earlier is scaffolding. That is why the fabric's T5–T9 have been deferred, and this plan does
not move them earlier.

## 5. The user flow this plan must end at

Mapped to `frontend-design-guide.md` §5, with the checkpoint that delivers each screen:

| Step | Screen | Delivered by | Proof |
|---|---|---|---|
| 1 | A. Welcome and workspace setup | E3, E9.1 | a signed-in user sees their workspaces |
| 2 | H. Invite and member management | E4 | owner invites; code works once, expires, revokes |
| 3 | B. Create or join session | E5.1 | two clients in one session |
| 4 | C. Session Mission Control | E5.7 | plan, lanes, activity, presence visible to both |
| 5 | D. Lane and agent panel | E7 | a lane runs an agent and reports status |
| 6 | E. Agent context preview | E6.5, E8.2 | bounded, attributable context before a run |
| 7 | G. Shared memory | E8, E9 | propose → approve → fresh → included; stale → excluded with reason |
| 8 | F. Snapshot review and apply | CP6 (not in this plan) | snapshot published, reviewed, applied without loss |

Steps 1–7 are this plan. Step 8 is CP6 and is out of scope here — it is named so the flow is not
mistaken for complete when E9 lands.

Every screen also inherits §6's state language: idle / in progress / success / recoverable failure /
retry, plus connected / reconnecting / offline / permission-revoked. `Memory stale` is one of the named
states and is E9.2's acceptance criterion.

---

## 6. Execution protocol

1. **One task per dispatch.** A fresh subagent gets the task's own brief, the interfaces it consumes,
   and the global constraints — never the whole plan.
2. **Review after each task** (spec compliance + quality), then a scoped re-review of fixes.
3. **Parallel only across disjoint file sets.** E1 ∥ E2 is the first pair; E6 ∥ E7 is the second. Two
   implementers never edit the same file in the same wave.
4. **Ponytail is active.** No abstraction with one implementation, no config for a constant, no
   scaffolding for a later wave. A deliberate ceiling gets a `ponytail:` comment naming the upgrade
   path.
5. **Gates are mechanical.** A wave closes only when its gate command runs and passes. "Looks done" is
   not a gate.
6. **No commits without authorization.** Changes stay in the working tree until the user says commit.
7. **Ledger.** Progress, rulings and parked findings go to
   `.superpowers/sdd/<plan>/progress.md` so a compacted session can resume.

## 7. Decisions still open

| # | Decision | Blocks | Default if unanswered |
|---|---|---|---|
| 1 | Editor's long-term home: vendored here, or separate fork repo | E0.5, CP1.5's fork clause | vendored, stock-VS-Code smoke tests |
| 2 | CODEOWNERS org/team slug | repository setup | none — needs a human |
| 3 | SECURITY.md reporting address | repository setup | none — needs a human |
| 4 | Auth provider for CP2.2 (Supabase vs. own) | E3.2 | provider abstraction, own implementation behind it |
| 5 | First Git host for CP6 | out of scope here | none yet |

Decision 4 is the only one that changes this plan's shape: if an external auth provider is chosen,
E3.2 becomes integration work rather than implementation. The abstraction is specified either way.

## 8. What this plan does not promise

- It does not close CP0's remaining evidence (signed acceptance, support matrix, two spikes,
  clickable prototype). Those need a human.
- It does not include CP6 (worktrees, snapshot transport, apply, conflict UX), so the MVP loop is
  incomplete until CP6 lands.
- It does not move the Memory Fabric's T5–T9 earlier than their dependencies allow.
