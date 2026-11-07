# CodeHaven concurrency baseline — what already exists before I-6

Measured 2026-11-05 on `cp5.7-lane-manifest` at `c469b6e9` (working tree carries the uncommitted I-3
changes), by read-only recon. This is the **pre-work state** for the I-6 increment ("agents editing the same
repository concurrently without overwriting one another"), whose design reference is
[`daemon-concurrency.md`](amoeba-multiplayer/daemon-concurrency.md). It exists so I-6 does not re-implement a
guard this tree already has — AGENTS.md §5.1 names that as the origin of this repo's worst drift.

Line numbers are as of this reading and will move. The claims are about **behaviour**, which is the part worth
trusting after the numbers rot.

## 1. There is no per-file content identity anywhere

- `apps/local-agent-bridge/src/commands/git.ts:59` — `gitStatus` returns `{repositoryRoot, branch, head}` and
  **no dirty list**.
- Every dirt check is a boolean on a string: `status.stdout !== ""` at `apply.ts:212`, `apply.ts:370`,
  `worktree.ts:275`, `worktree.ts:365`, `snapshot.ts:164` (plus `diff --quiet HEAD` at `:165`).
- The two content comparisons that exist are both **whole-tree**: `snapshot.ts:87` compares
  `rev-parse HEAD^{tree}` against an existing snapshot ref's tree (retry detection only), and
  `transport.ts:78,163,172` compare 40-hex commit oids.
- `apply.ts:268` produces a `treeOid` and **nothing ever compares it to a previously seen value**.
- Empty greps, stated because the absence is the finding: no `FSWatcher`/`watchFile`/`chokidar`/`watch` in any
  `apps/**/src` or `packages/**/src` (one stray comment at `packages/index-core/src/reindex.ts:19`); no
  `hash-object`, no per-path `ls-files`, no mtime capture, no checksum, no blob-shape comparison in the
  bridge; `createHash` appears once, for the named-pipe name (`endpoint.ts:27`).
  `apps/desktop-extension/src/session/incoming-changes.ts:92` carries `targetDirty` as a propagated boolean.

**Consequence for I-6:** Amoeba's guarantee (§2/§4c of the reference) is a *per-path* `<mode>:<blobsha>`
three-way compare at apply time. This repo has nothing equivalent, and cannot get one from `gitStatus` as it
stands, because the dirty list is never returned.

## 2. Apply is protected at commit level, not content level

- `apply.ts:79`, input `applyPayloadSchema` (`packages/contracts/src/git.ts:265`) = four ids + two commits —
  **no paths, no diff text**.
- It writes `merge --no-ff --no-commit <snapshotCommit>` into the target worktree (`:124-141`) and commits
  nothing itself (`:142-145`).
- The guards: `#requireAncestor` `:314` (base must be an ancestor of both HEAD and the snapshot →
  `stale_base`), `#requireCommit` `:305`, `#requireClean` `:348` → `dirty_target` `:370`.
- So the protection is "**refuse if the target has any dirt at all**", proven by `apply.test.ts:271`, where
  unrelated dirt blocks the whole merge. It is not a comparison of the files the change touches.
- A crash journal exists (`apply-recovery.test.ts:179,:204`, mode 0600) but is consulted only to
  disambiguate an already-dirty target (`apply.ts:362`) — **never before starting an operation**.

## 3. One worktree per lane is mandatory and already true

- The path is derived, never supplied: managed root `.git/codehaven/worktrees` (`worktree.ts:99`),
  `<managedRoot>/<sessionId>/<laneId>` (`:146`, `:383`), branch `codehaven/<sessionId>/<laneId>` (`:97`).
- `create` requires a clean root (`:365`), an attached HEAD (`:367`), `HEAD === baseCommit` (`:373`), and
  refuses a branch/head mismatch (`unsafe_branch`, `:182,:197`).
- **A shared checkout is unreachable in production and in tests** — "no shared-checkout fallback" is stated at
  `worktree-provisioning.ts:165` and `:248`, `lane-start.ts:29`, `agent-transport.ts:248`. The
  `"shared-checkout"` string in `mission-control.ts:98` / `mission-control-wire.ts:127` is a **display state**
  with no code that produces one.
- `managedDirectoryName` is an override used only by `test/worktree.test.ts:165`.

**Consequence:** two lanes cannot collide in the working tree today; they collide only when one lane's
snapshot is applied into another's. That makes I-6 a **merge/apply-time** problem, not a
who-holds-this-file problem — which is the opposite emphasis from the reference's heartbeat-lock layer.

## 4. No local lock, claim, lease, fence or idempotency comparison

- Grep `\block\b|lease|mutex|semaphore|reserv|idempoten|atomic|fence|concurrent|race|queue` over
  `apps/local-agent-bridge/src` returns: the `--force-with-lease` flag and its comment
  (`transport.ts:56,85,89`), a key copied into metadata (`snapshot.ts:280`), and a per-socket frame queue
  (`server.ts:905-920`) that serialises **one** connection, not two bridge clients.
- `git-recovery-journal.ts:33-45` is a genuinely atomic write (`open 'wx'`, 0600, rename) — a crash record,
  **not a lock**.
- `packages/contracts/src/git.ts:244` `idempotencyKey` is free-form `.min(1).max(128)` and `snapshot.ts:81-85`
  says in a comment that it is **never stored or compared**. It is a phantom input: validated on the wire,
  discarded by the handler.
- Claims and handoffs in `coordination/model.ts:82-172` / `mission-control.ts:377-381` are server-authored
  snapshots rendered read-only. **The bridge never checks a claim before it writes.**

## 5. Snapshot publish is already a real compare-and-swap

This is the strongest existing mechanism and I-6 should be built to match it, not to compete with it.

- `snapshot.ts:171-198` = `add -A` + `commit --no-verify` with a fixed identity (deliberately no workspace
  config, no hooks) → `update-ref <ref> <commit> <ZERO_OID>` at `:96`, where `ZERO_OID` (`:51`) makes the
  update **create-only** (`:47-49` says so).
- Ref shape `refs/cosession/<session>/<lane>/<snapshot>` (`contracts/git.ts:36`), derived from ids and never
  carried as input.
- Push (`transport.ts:88`) is `push --force-with-lease=<ref>:` with an **empty lease**, taken only when
  `ls-remote` shows the ref absent (`:84`). A differing commit at either end is `stale_ref` (`:78,:82`).
- Fetch (`:120`) has no `+`. **Bare `--force` appears nowhere, and no code path moves a `refs/heads/*`.**
- The remote is a name validated against `git remote get-url` (`:154`), and `gitRemoteNameSchema`
  (`contracts/git.ts:23`) blocks URL-shaped and argument-shaped values.

## 6. Ref- and path-shape guards are solid, and one is deliberately absent

- `repoRelativePathSchema` (`packages/contracts/src/ids.ts:45-57`) rejects control characters, backslashes,
  a leading `/`, drive letters, and empty / `.` / `..` segments; it is applied to `changedPaths` and
  `conflictedPaths` (`contracts/git.ts:173,302,334,382`) and **re-checked on merge output** at `apply.ts:380`.
- `isInside` (`worktree.ts:90`), symlink rejection (`:401,:404,:412-424`), realpath equality (`:435-446`),
  root match (`:354`), `managedBranchSchema` (`contracts/git.ts:54`).
- The "a local absolute path never reaches an API body" rule is enforced by **closed object construction, not
  a validator**: `localPathSchema` (`contracts/git.ts:97`) is only ever a result/journal field
  (`:132,:194,:206`); `worktree-provisioning.ts:208-213` builds `apiMetadata` from exactly four fields;
  `api-client.ts:880`, `lane-start.ts:31` and `worktree-provisioning.ts:77` restate the prohibition in
  comments; `api-client.ts:720-733` refuses a request path that escapes the origin.
- **Absent by design:** nothing rejects a ref name like `refs/heads/main`, because no API accepts a ref as
  input. The reference's `assertCoordinationRef` guard (`daemon-concurrency.md:259-264`) has no counterpart
  here — there is nothing to guard, and I-6 must not add a ref-shaped input just to validate it.

## 7. The server side: one conditional write, one dead engine, one live overlap rule

Second recon pass, same date, same commit. Read-only.

### 7a. The coordination engine is written and has almost no production caller

| concept | where | called from production? |
|---|---|---|
| intents, **resource claims**, handoffs, checkpoints/pause, approvals, event replay (`applyEvents`, `eventsAfter`) | `packages/collaboration-domain/src/engine.ts:102-119`, `createCoordinationEngine:202` | **NO** — zero hits for `createCoordinationEngine` in `apps/*/src`; only `apps/api/test/collaboration-activity.test.ts:3` and `tests/integration/{coordination,memory-coordination}/*` |
| `createLaneRegistry` (join/leave/`setAgentStatus`) | `src/lanes.ts:61-67,85` | **NO** — `test/lanes.test.ts` only |
| `createCoordinationBus` / `createEventCursor` (`applied`/`duplicate`/`gap`/`delayed`) | `src/delivery.ts:20,56` | **NO** — named in a comment only (`apps/api/src/collaboration-activity.ts:41`) |
| `buildSessionContext` | `src/context-package.ts:96` | **NO** |
| `createSession` / `closeSession` / `hasPrivateKey` | `src/session.ts:77,122` | **YES** — `apps/api/src/collaboration-sessions.ts:2-3,416` |
| `authorize` | `src/identity/authorize.ts` | **YES** — `apps/api/src/authorization.ts:4,86`, `server.ts:3012` |
| `createRoleMemoryPolicy` | `src/identity/memory-policy.ts` | **YES** — `collaboration-memory.ts:2,306` |
| `projectEvent`, `retryDelayMs` | `src/notifications.ts:44`, `delivery.ts:84` | **YES** — `apps/api/src/notifications.ts:2,180,211` |
| `canonicalResourceKey`, `resourcesConflict` | `src/resource-overlap.ts:11,48` | **YES, but presentation-only** — `apps/desktop-extension/src/coordination/model.ts:3-4,103,155` |

That last row is the most load-bearing line in this document. **An overlap rule already exists, is already
pure, and is already tested** — so I-6 must not write a second one (§5.1). The claim family above it is
contracts-plus-tests with no server writer: the shapes exist, nothing mints or consults them.

### 7b. Schema: one CAS token, no per-path ownership

- `0010`: `sessions:80`, `session_participants:95`, `lanes:121` — `lanes` carries `agent_status:128` and
  `coordination_state:129` and has **no version, no path column, and no unique `(path, lane)`** that could
  hold a claim. `plan_steps:151` has `version integer … check (version > 0):159` — **the only CAS token in
  the database**. `activity_events:198` has `schema_version:205`, `unique (workspace_id, workspace_sequence):211`,
  partial unique `(session_id, session_sequence):220`. `outbox_events:238` has `unique (event_id):248`.
  RLS enabled+forced on all (`0010:265,273,281,289,297,305,316`).
- `0015`: `lane_events:30`, uniques `:45-47`, RLS `:57`; `changed_paths:42` is **a reported fact, not a lock**.
- `0016`: `snapshots:52`, `unique (lane_id, idempotency_key):72` (so the key the bridge discards **is** stored
  server-side), state CHECKs, update policy `:103`; `0017` adds `resolved_at`.
- `0018`: `notifications:28`, `unique (recipient_id, event_id):37`, RLS `:52`; the outbox **lease** column
  `:77` with its claimable index `:83`. `0012:44` has a presence lease.
- No `etag`/`revision` column anywhere else. Timestamps only.

### 7c. Routes: exactly one conditional write, and no route appends a coordination event

`apps/api/src/server.ts` — `POST …/lanes/:laneId/snapshots:4403` (`snapshotPublishPayloadSchema`,
`contracts/src/git.ts:417`, parsed at `snapshots.ts:209`); `GET …/snapshots:4435`; `POST …/review:4465`
(**no body at all**); `POST …/apply:4494` (`snapshotApplyRecordPayloadSchema`, `git.ts:450`);
`POST …/resolve:4529` (`snapshotResolvePayloadSchema`, `git.ts:467`); `POST …/lanes/:laneId/events:4334`
(`laneEventEnvelopeSchema`); `GET …/events:4366` `?after&limit`; `POST /memory:5096`;
`POST /memory/:memoryId/decision:5164` (a **local** body parser, not a contracts schema);
`GET/POST notifications:5023,5054`; `POST …/plan/steps/:stepId/update:4782`.

**Conditional writes: one.** The plan-step update requires `expectedVersion` (`server.ts:1987-2008`,
`collaboration-plan.ts:283,328`, `postgres-plan.ts:170-194`) and answers `version_conflict` with the current
row (`server.ts:1930`). Everything else is unconditional or idempotent-by-unique-key. No `If-Match`, no
`ETag` — grep returns zero. And **no route appends a coordination event**: `createCollaborationActivityService`
(`server.ts:2618`) exposes an `append` (`collaboration-activity.ts:126`) with no POST /activity caller.

### 7d. Realtime has a real sequence; a decision moves no bytes

`GET /v1/workspaces/:id/events:5295` emits `ready` (`realtime-stream.ts:279`), `activity` (`:208`),
`lane` (`:247`), `revoked` (`:267`) and keep-alive comments (`:286`). `workspace_sequence` is assigned `max+1`
under `pg_advisory_xact_lock` (`postgres-activity.ts:147,200`) — a genuine serialisation point — while
`session_sequence` is *validated, not assigned* (`:30`). Resume works: an `id:` frame feeds `Last-Event-ID`,
which outranks `?after` (`server.ts:5351-5356`, `realtime-stream.ts:122-124,208`); `lane` frames deliberately
carry no `id:` (`:244-247`), and lane catch-up is a separate poll cursor.
The outbox path is real and correct — `memory.approved` drafted (`collaboration-memory.ts:424`) → `enqueue` →
`activity.append` → one `outbox_events` row → `claimPending` as a single
`update … where id in (select … for update skip locked)` (`postgres-activity.ts:349-373`) → `drain`
(`notifications.ts:141-211`, `DRAIN_LIMIT=20`) → `notifications.append`. **Nothing on disk moves.** The only
filesystem mutation in the product is the client's own `merge --no-commit`
(`apps/local-agent-bridge/src/commands/apply.ts:59-66`); the API merely records that it happened
(`snapshots.ts:315-373`, `recordApply`).

### 7e. Absences, named as greps that returned nothing

- **`reservation`: zero hits** in `apps/api/src`, `packages/db`, `packages/contracts`,
  `packages/collaboration-domain`. **`fence`: zero hits** in the same paths (the only matches are WebGL
  constants in `apps/web/node_modules` and the phrase "second line of defence" in
  `packages/contracts/src/logging.ts:9`). No reaper of any kind.
- No file/path claim table — nothing stores `(path, lane)` ownership.
- No per-resource version or revision. `snapshots.state` transitions on `where state = …` only;
  `base_commit` is recorded and compared **for idempotency equality** (`snapshots.ts:136`), never asserted as
  "still current".

## What I-6 is therefore actually about

| The reference's layer | This tree |
|---|---|
| Per-path content identity + three-way compare at apply | **missing** — dirt is a whole-tree boolean, and `gitStatus` does not even return the dirty paths |
| Advisory overlap awareness fed by a dirty-file heartbeat | **missing on the local side**; the *rule* itself already exists and is pure (`resource-overlap.ts:11,48`), but only a presentation model calls it |
| A write gate that refuses before the tool runs | **partial** — `apply` refuses on any dirt, `create` refuses on a dirty root; neither compares the content of the files it touches |
| CAS + fence + TTL lease | **one precedent, server-side**: `plan_steps.version` + `expectedVersion` + `version_conflict`. A second, better one exists locally: create-only `update-ref` + empty-lease `--force-with-lease`. No fence, no reservation, no reaper. |
| Shadow refs a peer may force-fetch, guarded by ref name | **not applicable** — refs here are derived from ids and never peer-supplied; adding a ref-shaped input to then validate it would create the hazard |
| Dead-code coordination engine waiting for a caller | **the single biggest fact** — claims, handoffs, replay, bus and cursor are written and tested with zero production callers |

Three planning conclusions follow, and they are not the reference's emphasis:

1. **The worktree split already prevents local collisions.** Two lanes cannot be in the same working
   directory. So I-6 is about the **apply/publish boundary**, not about who holds a file.
2. **Overlap detection must reuse `resourcesConflict`, not re-invent it** — the repo's own §5.1.
3. **A conditional write has exactly one shape in this codebase** (`expectedVersion` → `version_conflict` with
   the current row). Extending snapshots to that shape is a precedent followed, not a new mechanism.
4. **`idempotencyKey` is stored server-side and discarded locally** — the bridge comment at `snapshot.ts:81-85`
   says it is never stored or compared. That is a phantom input on one side of the wire and a real unique
   index (`0016:72`) on the other, and it should be resolved in I-6 rather than left as drift.
