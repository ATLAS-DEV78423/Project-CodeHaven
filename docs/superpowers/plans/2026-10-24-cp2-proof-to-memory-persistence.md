# From CP2 proof to memory persistence — the next course of action

> **For agentic workers:** execute wave by wave. Each task is dispatchable to a fresh subagent with
> its own brief, the interfaces it consumes, and the global constraints. Gates are mechanical: a wave
> closes when its command runs and passes, not when the code looks done.

**Goal:** turn what is already built into something proven (CP2 exit evidence on real Postgres), then
carry the one real cross-system seam into durable, authorized, shared memory (CP3 + Fabric T7).

**Why this document exists:** six plans and seven architecture documents exist. Every one is correct
in isolation. None of them answers "what is actually connected to what, right now, and what is the
next thing that must be true". This document answers that, then orders the work.

**Sources this plan argues from:**

- `references and planning/development-roadmap-and-checkpoints.md` — CP2/CP3/CP4/CP7 scopes and gates
- `references and planning/architecture-blueprint.md` — module boundaries, two-repository rule
- `references and planning/backend-blueprint.md` — data model, API surface
- `references and planning/implementation-plan.md` — phase task lists
- `docs/architecture/shared-memory-fabric.md` — what the fabric implements, and what is deferred
- `docs/architecture/memory-coordination-integration.md` — the one seam
- `docs/architecture/agent-memory-prompt.md`, `docs/architecture/memory-threat-model.md`
- `docs/superpowers/plans/2026-10-23-programme-execution-plan.md` — the wave ladder this plan continues
- `docs/handoffs/2026-10-23-unified-status-and-plan.md` — verified state and the standing protocol

---

## 1. Verdict

**The pure domain is coherent and genuinely integrated. The product is not.**

Two different questions hide inside "is the integration good":

| Question | Answer |
|---|---|
| Do the fabric and the coordination engine compose correctly? | **Yes.** The seam is one decision (memory is a resource kind), the overlap rule is right, the event schemas are strict, and the cross-system suite composes both sides for real. |
| Is anything wired so a user can see it? | **No.** Nothing emits a memory coordination event, nothing persists memory, and the authorization rule the fabric needs exists twice — and the copy that is actually in the selection path is the permissive one. |

So: **good enough to build on without rework, not good enough to ship.** The domain does not need to
be redesigned. It needs three things: a database that has actually run, one authorization rule instead
of two, and a durable store for the things the projection currently holds in memory.

---

## 2. What is actually connected (verified in code, not read off a status table)

| Chain | Evidence | Proven by |
|---|---|---|
| contracts → memory-core → context-core | `memory-core` depends on `contracts` only; `context-core` on both | 108 package tests, all passing |
| memory item as a coordination resource | `coordinationResourceKindSchema` contains `"memory"` (`contracts/src/coordination.ts:34`); `resourcesOverlap` treats it as identical-key-only (`resource-overlap.ts:18`) | coordination suite |
| four memory coordination event types | `contracts/src/coordination.ts:85-88`, payload schemas at `:483-660` | contracts tests |
| freshness input | `apps/local-agent-bridge/src/workspace-state.ts` produces `LocalWorkspaceState` from a real worktree | 10 tests against real git repos |
| prompt package | `buildAgentStartMemoryPackage` in `context-core/src/session-start.ts` | context-core tests |
| the two sides composed | `tests/integration/memory-coordination/end-to-end-integration.test.ts` | 15 tests |
| identity/roles/invites/audit over HTTP | `apps/api/src/server.ts` — 9 auth routes, workspaces, members, invitations | 183 api tests |
| persistence behind ports | `createPostgresPorts` returns all ten ports | **nothing** — no database has run |

The last row is the problem with the whole table. Everything above it is proven by an in-process test.

---

## 3. What is not connected, ordered by the cost of leaving it

### 3.1 No Postgres adapter has ever executed

Nine migrations, ten ports, ~1,400 lines of adapter code, and every `DATABASE_URL`-gated test skips on
this machine. The schema has never been applied by the real engine either. This is the single highest
risk in the repository: it is the largest body of code whose correctness is asserted by review alone.

Expected to surface on first run: a column that does not exist, a `::uuid` cast on a text parameter, an
`on conflict` that does not match the actual unique constraint, or an RLS policy that blocks a fixture.
Each is cheap to fix once seen and impossible to see now.

### 3.2 The memory authorization rule exists twice, and the wired copy is the permissive one

This is the defect that matters for the fabric, and it is not recorded anywhere.

- `packages/collaboration-domain/src/identity/memory-scope.ts` — `authorizeMemoryScope(actor, scope,
  operation, ownerUserId)`. Role-ranked: a viewer reads workspace memory, an editor writes it, a
  commenter writes session memory, private scopes require ownership, a removed actor is denied.
  **It has no production consumer.** Only its own test and the barrel export reference it.
- `packages/memory-core/src/policy.ts` — `createDefaultMemoryPolicy()`, which is what
  `selectMemoryForContext` falls back to (`memory-context.ts:259`). Its `canRead` is scope-aware but
  role-blind, its `canPropose` returns `true` for every actor and every scope, and `canApprove` accepts
  any `user` or `system` actor with no role check.

The cross-system test passes `memoryPolicy: {}` (`end-to-end-integration.test.ts:109`), so it exercises
the permissive default and never touches the role rule. A viewer approving workspace memory would pass
every test in the repository today.

Nothing is exploitable yet, because nothing calls `selectMemoryForContext` outside tests. It becomes a
real authorization bypass on the day the bridge exposes `memory.approve` (programme wave E8.1). Fixing
it costs one small task now and a redesign of two packages later.

### 3.3 No durable store for anything the fabric or the engine models

`packages/db` has: users, devices, workspaces, memberships, repository_links, invitations,
audit_events, account_credentials, email_challenges. It has **no** `sessions`, `lanes`, `plan_steps`,
`activity_events`, `memory_items`, `memory_anchors`, or `memory_events`.

So the coordination engine's session/lane/plan model and the memory projection both live entirely in
process memory. `shared-memory-fabric.md` §6 lists T7 as blocked by CP2 — CP2.1 is now built, so the
remaining blockers are CP3 (durable events) and the missing memory tables. That reordering is worth
recording because it moves T7 closer than the document implies.

### 3.4 No realtime transport

`POST /v1/realtime/ticket` mints a signed, 2-minute, workspace-scoped ticket after a live membership
re-check. Nothing consumes it. The CP2 exit gate's fifth criterion — "revoked members … cannot continue
receiving authorized realtime data after the configured short refresh boundary" — cannot be evaluated
against a transport that does not exist.

### 3.5 Context selection has no index

`localIndexHits` is always `[]` in every call site. CP4 does not exist, so the context preview, the
retrieval baseline, and the "source never leaves the machine" instrumentation test are all unbuilt.

### 3.6 Documentation rot (each one is a trap for the next session)

| Document | Says | Reality |
|---|---|---|
| `development-roadmap-and-checkpoints.md` checkpoint table | CP2 "not started" | CP2.1–CP2.4 built and tested; only CP2.5 is missing |
| `implementation-plan.md` phase table | Phase 0 "not started, `docs/architecture/` does not exist" | the directory exists with seven documents |
| `implementation-plan.md` phase table | Phases 2–3 "not started" | Phase 2 is substantially built; Phase 3 is modelled in the pure domain |
| `shared-memory-fabric.md` §6 | T7 blocked by CP2 identity | CP2 identity is built; T7 now needs CP3 plus memory tables |
| `unified-status-and-plan.md` §2.2 | `packages/db` has "three migrations" | seven (0004 credentials, 0005 RLS, 0006 shape, 0007 pre-membership) |
| `architecture-blueprint.md` + roadmap global constraints | "do not vendor all VS Code source into the platform monorepo" | 20,790 vendored files under `vscode/` |

The last one is the open CP0 decision, not a bug: it needs a human, and it shapes CP1.5 and CI.

---

## 4. Dependency graph for the next waves

```
A  prove it in CI (Postgres + e2e)      ← unblocks every gate below
│
├─► B  close CP2 (CP2.5 + realtime clause)
│        │
│        └─► D  CP3 durable control plane (sessions/lanes/plan/activity/outbox)
│                 │
│                 └─► E  memory persistence (Fabric T7) ──► T8 sharing
│
├─► C  one authorization rule for memory   (independent, small, do it early)
│
└─► F  CP4 index + context delivery        (after D; parallel with E if files stay disjoint)
```

**A is not optional and not parallel with anything.** Every checkpoint gate in the roadmap is an
end-to-end assertion against a real database; without A, B through F all produce evidence that cannot
be trusted, which is the exact failure this repository has already had twice.

---

## 5. Waves

Sizes: **S** = one file or one small edit, **M** = one module with its tests, **L** = a package.

### Wave A — Prove it in CI

The gate that turns ~1,400 lines of adapter code from "reviewed" into "proven".

**Progress 2026-10-24.** A1 is written (`.github/workflows/ci.yml`: `postgres:16`, a
`nosuperuser nobypassrls` role, `DATABASE_URL`, skip assertions) but the workflow has never executed —
this machine cannot run a GitHub Actions job. A2 was executed anyway, locally, against PostgreSQL 16.14
provisioned the same way, and it found three defects in the first minutes:

| Finding | Fix |
|---|---|
| `set_config(..., true)` leaves the custom GUC as the EMPTY STRING at commit, so `current_setting(name, true)::uuid` raises 22P02 instead of matching zero rows — on every pooled connection after its first workspace transaction | migration `0008_context_setting_null_safety.sql`; `nullif(..., '')::uuid` in six policies; a regression test and a static guard |
| The reactivation test counted rows without a tenant context, so it would have passed for the wrong reason | count inside `inWorkspace` |
| The account test asserted a case-insensitive lookup the design does not offer | assert the normalized contract plus the unique-index guarantee |

The live port suite went from 3/10 to 11/11. The `packages/db` isolation script was run through the
`pg` client (no `psql` on this machine) and passes, including the empty-context case.

| Task | Title | Size | Depends |
|---|---|---|---|
| A1 | CI job with a `postgres:16` service, a non-superuser role that owns nothing, and `DATABASE_URL` exported to `pnpm test` | S | — |
| A2 | Run `packages/db` and `apps/api` gated suites against it; fix every failure the real engine reports — **done 2026-10-24**, see the progress note below | M | A1 |
| A3 | Confirm the editor-hosted smoke tests pass under xvfb; record the CP1.5 evidence bundle | S | — |
| A4 | Make "skipped" visible: fail CI if a `DATABASE_URL`-gated test skips while `DATABASE_URL` is set — **written 2026-10-24** for the two re-runnable suites; unexecuted | S | A2 |

**Why A1 is a non-superuser role.** Superusers and `BYPASSRLS` roles ignore policies even with
`force`. A superuser CI role makes every policy test pass while proving nothing — the vacuous-gate
failure mode this repository already fixed once for `test:e2e`.

**Gate:** all seven stable commands green on `ubuntu-latest`, with zero unexplained skips. The ten
`postgres-ports-live` tests, the three `packages/db` gated tests, the six `apps/api` gated tests, and
the RLS isolation test all execute and pass. Locally: the eleven live port tests pass, and the RLS
isolation script passes when driven through the `pg` client.

**Stop condition:** if the live suite fails in a way that requires changing a port's semantics rather
than an adapter's SQL, stop and record it — that is a design finding, not a fix.

### Wave B — Close CP2

| Task | Title | Size | Depends |
|---|---|---|---|
| B1 | CP2.5: read local remote/HEAD through the bridge, return the proposed repository identity, require explicit confirmation, handle no-remote / multiple / changed / detached HEAD — **done 2026-10-24**, see the note below | M | A2 |
| B2 | ~~Realtime clause: minimal transport, or a written amendment~~ **done 2026-10-24** — `docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md`; the gate is split, the provable half stays, the transport-dependent half moves to CP3.4 and CP3's exit gate | — | — |
| B3 | CP2 evidence bundle: one command per exit-gate criterion, recorded, naming ADR-0003 for the split criterion — **done 2026-10-24**, `docs/evidence/2026-10-24-cp2-exit-gate.md` | S | B1, B2 |

**Why B2 was a decision and not a task.** The roadmap puts realtime in CP3 (CP3.4). CP2's exit gate
nonetheless required a revocation-through-realtime assertion, which needs a live channel to assert
against — and no channel exists. A throwaway transport would have certified code scheduled for
replacement at CP3.4. The gate is now split: the ticket-minting half stays in CP2 (it re-reads live
membership at mint time, carries no role, expires in two minutes), and the socket-close half is carried
verbatim into CP3.4 and CP3's exit gate. Both gates cite the ADR.

**The condition that would reopen it.** If any transport ships before CP3.4, the deferred criterion
binds on whatever shipped, because the "no channel exists" argument stops holding.

**B1 done 2026-10-24.** Built as four small pieces, each with its own fixtures:

| Piece | Where | What it settles |
|---|---|---|
| the normalizer + proposal | `packages/contracts/src/repository.ts` | one notion of "the same repository" — scp, https and ssh collapse to `host/path`, and a credential cannot survive the canonical form |
| `git.identity` | `apps/local-agent-bridge/src/commands/git.ts` | reads `git config` + `rev-parse` only; proposes origin over any other remote, and asks instead of guessing when there is no origin |
| the confirmation | `POST /v1/workspaces/:id/repository` | `workspace.update` (owner-only), `409 conflict` on a changed identity unless `replace` is set, `confirmed_by`/`confirmed_at`/`confirmed_head` recorded (migration 0009) |
| the read | `GET /v1/workspaces/:id/repository` | any member sees which repository they are working in |

Two decisions worth carrying forward:

- **`workspace.update` is the gate, not a new action.** Linking a repository changes the workspace
  record itself, and the matrix already has an owner-only action for that. Adding a `repository.link`
  action would have widened the matrix for no gain.
- **The proposal's state IS the user's next action.** `no_repository`, `no_remote`,
  `unsupported_remote`, `multiple_remotes`, `detached_head`, `ready` — a separate `nextAction` field
  would be a second thing to keep in step with the first.

Not done, and deliberately: no editor surface renders the proposal yet. The extension's bridge client
gained `gitIdentity`; a command and a view are CP7 polish, and the roadmap's CP2.5 check is about the
behaviour, which the fixtures now prove.

**B3 done 2026-10-24.** `docs/evidence/2026-10-24-cp2-exit-gate.md`. Six criteria, six commands, and
the result each produced — 30 / 120 / 54 / 48 / 33 / 46 passing assertions, all run on the date. The
bundle also records the five stop conditions (none triggered) and the five things it does not prove.

Two honest gaps it names rather than hides:

- **`packages/db/test/policies.test.ts` fails locally with `DATABASE_URL` set** — it drives `psql`,
  which this machine lacks. Not counted as evidence; CI runs it.
- **The CI job has never executed.** Real evidence, not yet reproducible elsewhere.

**Gate:** the six CP2 exit criteria each name the command that proves them, and all six run green.

**Gate status 2026-10-24: satisfied.** CP2 closes with one criterion split by ADR-0003 and one
database-layer assertion carried by CI.

### Wave C — One authorization rule for memory

Small, independent of A and B, and it must land before the bridge exposes approve/archive.

| Task | Title | Size | Depends |
|---|---|---|---|
| C1 | Move the `MemoryPolicy` interface into `packages/contracts` (type-only — no new runtime dependency, so no ADR) and re-export it from `memory-core` for compatibility | S | — |
| C2 | Implement `createRoleMemoryPolicy({ actor })` in `collaboration-domain` | M | C1 |
| C3 | Make `selectMemoryForContext` require an explicit policy; delete the permissive default | S | C1 |
| C4 | Change the cross-system test to pass the role policy and assert viewer/commenter/editor/owner outcomes, including "a viewer cannot approve workspace memory" | M | C2, C3 |

**C1–C4 done 2026-10-24.** Two corrections to the plan above, both found by executing it:

1. **C2 could not delegate "every decision" to `authorizeMemoryScope`.** Settling a memory is an
   approval, and `WORKSPACE_ACTION_MATRIX` makes approvals owner-only while
   `authorizeMemoryScope(editor, "workspace_shared", "write")` allows. The scope rule has one
   `write` where the product has two acts. Settling now goes through `authorize()`, proposing stays on
   the scope rule, and private scopes are decided by ownership. The stricter rule won because a policy
   that widens a role's authority is not a decision this wave was entitled to make. See `progress.md`
   §5.3.
2. **C3's "keep it as a renamed test fixture" was not enough.** A second implementation that still
   exists is a second implementation. `createDefaultMemoryPolicy` is deleted; the two `context-core`
   test files that needed permissiveness declare a local stub that is obviously a stub.

**Why the interface moves to `contracts`.** `collaboration-domain` depends on `contracts` only, and
`memory-core` likewise. Putting the interface in `contracts` lets the coordination side implement it
with **zero new package edges**; any other home adds either `collaboration-domain → memory-core` or
`context-core → collaboration-domain`, and both couplings are worse than a type in the leaf.

**Gate:** exactly one implementation of "who may read, propose, approve or archive a memory in scope
X"; a test proves a viewer is denied approval and a non-owner is denied private-scope access; deleting
the permissive default breaks nothing outside tests.

### Wave D — CP3, the durable control plane

The real next checkpoint. Same shape as CP2: migration, port, adapter, route, test.

| Task | Title | Size | Depends |
|---|---|---|---|
| ~~D1~~ | ~~Migrations: `sessions`, `session_participants`, `lanes`, `plan_steps`, `step_dependencies`, `activity_events`, `outbox_events` — every workspace-owned table carries `workspace_id`~~ **done 2026-10-24** | M | A2 |
| ~~D2~~ | ~~Session and lane services behind ports; `authorize()` on every mutation; session membership cannot exceed workspace permission~~ **done 2026-10-24** | M | D1 |
| ~~D2.5~~ | ~~Routes for D2: ten endpoints, each authenticating and mapping a `SessionRejection` to a wire code. No re-authorization in the handler~~ **done 2026-10-24** | M | D2 |
| ~~D3~~ | ~~Plan steps with optimistic versioning and explicit conflict responses (never last-write-wins)~~ **done 2026-10-24** | M | D2 |
| ~~D4~~ | ~~Durable activity: sequence per workspace, idempotency by event id, outbox, cursor replay~~ **done 2026-10-24** | L | D1 |
| ~~D5~~ | ~~Realtime transport (SSE first) with workspace-scoped subscription, live membership re-check, and close-on-revoke~~ **done 2026-10-24; ADR-0003 discharged** | M | D4, B2 |
| D6 | Postgres adapters for all of the above, with the same context discipline as CP2 | M | D4 |

**D1 landed as `0010_durable_control_plane.sql`** (ten migrations now). Two things D4 must not
re-litigate:

1. **The log carries two sequences, not one** (`docs/adr/ADR-0004-two-sequences-in-the-activity-log.md`).
   `workspace_sequence` is gapless per workspace and is
   what a client cursors over; `session_sequence` is gapless per session and is the number
   `engine.ts` stamps and `applyEvents` validates. A per-workspace number cannot replay into a
   per-session engine — the second session's first event would be N+1, not 1 — and a per-session
   number cannot answer "what did I miss in this workspace". D4 allocates both; the schema enforces
   uniqueness of each in its own scope and that `session_sequence` is present exactly when
   `session_id` is.
2. **`activity_events` is append-only at the command level** — `for select` and `for insert` policies
   only, so UPDATE and DELETE affect zero rows. If a repair ever needs to correct the log, that is a
   new event, not an update. `outbox_events` is the one control-plane table that mutates.

Also settled in D1 and not to be "simplified": `lanes` keeps `agent_status` (lane registry) and
`coordination_state` (engine) as separate columns; `session_participants` stores `joined_as_role`, a
snapshot, never the live authority.

**D2 landed as `apps/api/src/collaboration-sessions.ts`** (26 tests). Three things later tasks must
not undo:

1. **`authorize()` lives in the service, not the route.** CP2 put it in handlers because a handler was
   the only way in. D5 adds an SSE entry point and the bridge adds a third; a check repeated per entry
   point is one omission away from a hole. A route calling this service authenticates and shapes the
   response, and does not authorize again.
2. **The role comes from the live membership, not from the actor.** `authenticate` builds the actor
   from the device row, whose `role` is a snapshot written at bind time — only `removedAt` is joined
   live. Authorizing from `auth.actor.role` would let a demoted member keep their permissions until
   they signed in again, which on D5's long-lived stream may be never. Every service operation reads
   `MembershipPort.findMembership` instead.
3. **No input type carries a role.** A participant's `joinedAsRole` is read from their membership, so
   "a session role cannot exceed the workspace role" is unrepresentable rather than checked.

`LanePort.setLaneAgentStatus` never writes `coordination_state`; the engine remains its only writer.
Lane activity is deliberately not audited — it belongs to `activity_events` (D4), not to the audit
trail.

**D2.5 landed as ten routes** under `/v1/workspaces/:id/sessions/...`. Sessions are nested under the
workspace on purpose: the flat `/v1/sessions/:id` form would take the workspace from the caller's
device row, so a session in another workspace would be a silent mismatch instead of a refusal. Two
things it settled:

1. **Writes that can collide report their outcome; they do not throw.** `createSession`,
   `addParticipant` and `saveLane` return `boolean`. The first version threw, and the route answered
   `500` for a duplicate id — the defect a route test found immediately. `false` maps to a conflict,
   and the decision stays where the constraint is.
2. **`already_exists` is not `conflict`.** A taken id is "pick another"; a refused state change is
   "re-read, do not retry". Both 409, different messages, because the client should do different
   things.

The route preamble (`sessionCaller`) authenticates and validates the path, and deliberately does NOT
authorize — a second check there would read the device row's snapshot role while the service reads the
live membership.

**D3 landed as `apps/api/src/collaboration-plan.ts`** plus five routes and 26 tests. Three things to
carry forward:

1. **A version conflict returns the row that won**, in the error envelope's `details`. The product rule
   is "no silent overwrite; conflicts preserve both sides", and a bare 409 preserves nothing — the
   losing client would re-read and guess. `errorEnvelopeSchema` already allowed `details` (32 keys,
   4 KiB), so no contract change was needed.
2. **The cycle check is not atomic.** `step_dependencies` refuses a self-edge, not a cycle, because a
   trigger walking the graph under RLS is the recursion trap 0005 records. The service walks the edge
   set instead, which is a read-then-insert: two concurrent opposite edges could each pass. D6 must put
   the walk and the insert in one transaction with a lock on the session's steps.
3. **Authorization is now one implementation**, `apps/api/src/authorization.ts` (`resolveLiveActor`,
   `allowedFor`). The plan service needed the same pair the session service had; copying it would have
   reproduced the duplicate-rule defect this repository already fixed once for memory.

Plan steps have no delete — `state: "abandoned"` retires one without erasing the intent — and no audit
trail: a plan edit is content and belongs to `activity_events` (D4), not to the access-decision log.

**D4 landed as `apps/api/src/collaboration-activity.ts`** plus one read route and 22 tests. Four things
D5 and D6 must carry:

1. **There is no append route.** A log a client can write is a log a client can forge. Events are
   appended by the service that performed the mutation; the public half is the read-only replay.
2. **`append` is one operation by construction.** The port takes the event and the outbox id together,
   so an event cannot be written without being queued. It also owns the workspace-sequence allocation
   and the session-sequence check, because both need the same read. The memory adapter has **no `await`
   inside `append`** — that is the in-memory transaction, and D6 must reproduce it with `begin`/`commit`.
3. **The event's actor must be the caller, and the action is derived from the type.** Otherwise a
   caller can attribute an action to someone else, or append a memory approval the memory policy would
   have refused. `memory.*` maps to `memory.propose` / `memory.approve`, everything else to
   `session.update`.
4. **A cursor past the end is an empty page, not an error**, and the response carries `caughtUp`. A gap
   is the client's judgement, made with `createEventCursor`'s existing vocabulary — do not invent a
   fifth status.

**D5 landed as `apps/api/src/realtime-stream.ts`** plus one route and 9 tests. ADR-0003's deferral is
discharged there, in writing. Three things it settled:

1. **The stream reads the log by cursor; it does NOT drain the outbox.** This corrects what D4's note
   said. An outbox row is unique per event, so "delivered" cannot mean "delivered to each of N
   subscribers" — a stream that marked it would claim a fan-out it did not perform. `outbox_events`'
   consumer is a separate push channel for clients that were not connected (CP7).
2. **The recheck interval IS the guarantee.** `recheckMs` (default 5 s) is the "configured short
   refresh boundary"; the test sets 30 ms and asserts the `revoked` frame plus a closed socket within
   500 ms. Guard both waits with a timeout so a stream that never closes fails instead of hanging.
3. **`Last-Event-ID` outranks `after`.** A reconnecting `EventSource` sends the header and nothing
   else; trusting a stale query cursor would replay events the client already applied.

Only removal closes the stream. A demotion does not — a viewer may read the log — and that is recorded
in ADR-0003's discharge so a future checkpoint does not mistake it for an oversight.

**Gate:** two clients create and join one session, edit a plan with conflict detection, disconnect,
reconnect, and reach canonical state through replay; a revoked member's stream closes; duplicate,
reordered and missing events are repaired.

**Stop condition:** if the coordination engine's in-process `delivery.ts` and the durable outbox
disagree about ordering, stop — that is a contract decision, not an implementation detail.

### Wave E — Memory persistence (Fabric T7)

| Task | Title | Size | Depends |
|---|---|---|---|
| E1 | Migrations: `memory_items`, `memory_anchors`, `memory_events` with workspace scoping and RLS policies in the CP2 pattern | M | D1 |
| E2 | Event ingestion: validate, idempotency by event id, per-workspace sequence, then apply to the projection | M | E1 |
| E3 | Rebuild-on-read or rebuild-on-start from the event log; prove `rebuild(events)` equals the live projection | M | E2 |
| E4 | Routes for propose/approve/archive/refresh behind `authorize()` **and** `createRoleMemoryPolicy` from wave C | M | C4, E2 |
| E5 | Two-client sharing: an approved memory written by one client is in the other's next agent-start package | M | E4, D5 |

**Gate:** an approved memory crosses clients; a viewer cannot approve; a stale item is excluded with a
reason; a replayed stream rebuilds an identical snapshot from the database.

**Note on RLS:** memory tables are workspace-scoped, so they take the ordinary tenant policy from
0005 — no pre-membership exemption is needed. The one query that will need thought is "all memory in
the workspaces I belong to", which is the same shape as `listWorkspacesForUser` and reuses 0007's
`codehaven.user_id` self-read.

### Wave F — CP4 index and context delivery

| Task | Title | Size | Depends |
|---|---|---|---|
| F1 | `packages/index-core`: safe scan, ignore policy, path boundaries, content hashes into local SQLite | L | A2 |
| F2 | Incremental scan and watcher reconciliation against Git HEAD | M | F1 |
| F3 | FTS5 lexical + symbol retrieval, bounded excerpts, explainable reasons | M | F2 |
| F4 | Feed real `localIndexHits` into context assembly; context preview with include/exclude | M | F3 |
| F5 | Network instrumentation test: no source excerpt reaches the backend | S | F4 |

**Gate:** CP4's exit gate — index private and rebuildable, retrieval explainable, preview inspectable,
secrets and excluded files absent from agent input, baselines recorded.

---

## 6. Decisions only a human can make

| # | Decision | Blocks | Default if unanswered |
|---|---|---|---|
| 1 | The editor's long-term home: vendored here, or a separate fork repository | CP1.5's fork clause, CI shape | vendored, stock-VS-Code smoke tests |
| 2 | ~~CP2's realtime clause: minimal transport now, or amend the gate~~ | — | **decided 2026-10-24**: amended in writing, `ADR-0003` |
| 3 | CODEOWNERS org/team slug | repository setup | none — needs a human |
| 4 | `SECURITY.md` reporting address | repository setup | none — needs a human |
| 5 | First Git host for CP6 | out of scope here | none yet |

Decision 1 is the only one left that can invalidate work already done.

---

## 7. Execution protocol

1. **One task per dispatch.** A fresh subagent gets the task's brief, the interfaces it consumes, and
   the global constraints — never the whole plan.
2. **Review after each task**, then a scoped re-review of the fixes.
3. **Parallel only across disjoint file sets.** C runs beside A and B; F runs beside E.
4. **Gates are mechanical.** A wave closes when its command runs and passes.
5. **No commits without authorization.** Changes stay in the working tree until the user says commit.
6. **Record what worked, not only what failed.** A validated approach is as much a finding as a bug.
7. **Ledger.** Progress and parked findings go to `.superpowers/sdd/<plan>/progress.md`.

---

## 8. What this plan does not promise

- It does not close CP0's remaining evidence (signed acceptance, support matrix, two spikes, clickable
  prototype). Those need a human, and CP0 is still formally unmet.
- It does not include CP5 (agent adapters), CP6 (worktrees and snapshot transport), or CP7's UI polish.
  The MVP loop is incomplete until CP6 lands, and no amount of memory work changes that.
- It does not promise that CI will pass on the first attempt. Wave A exists precisely because nobody
  knows yet.
- It does not move T8 (two-user/two-agent synchronisation) earlier: T8 needs T7 proven, not modelled.
