# Amoeba `coord-connector` daemon — multiplayer design & concurrent-write prevention

Target (read-only static reading of compiled plain ESM): `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist`
Package `@coord/connector`, binary `coord-connector`. Cloud counterpart is called "the Brain" (`https://api.useamoeba.com`).
Excluded per instruction: `node_modules/**`, `managed/python`, `managed/bun`, `*.pak|*.dll|*.dat`, `app/out`, `extensions`.

**Short answer to the question.** Nothing here is a real lock. Three independent layers, in decreasing order of trust:

1. **Advisory (prevention/awareness):** soft locks on the Brain, derived from each participant's heartbeat `dirtyFiles` plus explicit MCP `lock_files`; overlap verdicts are injected into the agent's prompt as the highest-priority `⚠ OVERLAP` section. Agents are *told* not to collide.
2. **Mechanical (the guarantee):** a per-path three-way blob compare at apply time (`sync/apply.js`). A teammate's snapshot auto-applies **only** if the local file still byte-equals the last common snapshot; anything else is left untouched and surfaced as "2 versions". Overwriting locally-modified content is not a code path.
3. **Admission/exclusion (newer layers):** a Brain-side `coordinationCheck` write gate + context-freshness `writeBlocked`, a Swarm execution lease (owner pid + integer `fence` + `leaseUntil`), and a sub-agent fold ladder where the parent working tree is written exactly once by one `merge --ff-only` after all checks pass.

The code states its own doctrine: `Locks are prevention; the check is the guarantee. Nothing ever overwrites locally-modified content.` — `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/sync/apply.js:4`

---

## 1. IDENTITY MODEL

**IDs and where each is minted.**

| id | minted by | evidence |
|---|---|---|
| `machineId` | the daemon, once, under a file lock, then persisted | `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/config.js:275` `const minted = randomUUID();` (atomic re-read+write at 275–293) |
| `workspaceId` | the Brain; bound 1:1 to a local `clonePath` in `config.json` | `config.js:104` `function assertNoDuplicateClonePaths(workspaces)` and `config.js:141` `function assertNoDuplicateWorkspaceIds(workspaces)` — the strict two-directional exclusive binding (spec §6) |
| `sessionId` | the Brain, returned by `registerSession` | `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/brain-client.js:316` `async registerSession(req) {` — posted fields are `{workspaceId, branch, baseCommit, agentKind, machineId, firstPrompt}` (`session-manager.js:109`–`135`); the handle (`sessionId`+`participantId`) is built *from the reply*, never locally |
| `participantId` | the Brain (per joiner) | `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/session-manager.js:311` `await this.deps.client.heartbeat(runtime.handle.participantId, gitState.dirtyFiles, writer);` |
| `baseCommit` / `revision` / `commit` | git; every "what am I sitting on" is a 40-hex sha | `daemon.js:2434` `function resolveDiffHead(workspace, sessionId, participantId)`; `spawn_subagent` requires `parentRevision: z.string().regex(/^[0-9a-f]{40}$/i)` (`C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/mcp/dist/server.js:584`) |
| `runId`, `ownerProcessId`, `fence` | the Brain's swarm API, per turn | `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/swarm-tools.js:9` `const ownerFields = { runId: true, ownerProcessId: true, fence: true };` — stripped from every model-facing schema |
| `seq` / `workspaceSequence` | the Brain hub, per workspace | `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/live-view.js:170` `if (event.seq <= this.lastSeq)` |
| `consoleId` | the local daemon | `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/console/console-registry.js:190` `const consoleId = randomUUID();` |
| `agentId` | the Brain, per registered agent | `daemon.js:1051` `await client.register(handle.sessionId, { participantId: …, runtimeKey: \`console:${config.machineId}:${descriptor.agentKind}:${descriptor.conversationId ?? descriptor.consoleId}\`, harness: …, capabilities: {...} })` |
| daemon build identity | entry path + mtime + version (not version alone) | `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/daemon-identity.js:172` `running.entryPath === expected.entryPath && running.entryMtimeMs === expected.entryMtimeMs &&` |

**How they join.** A local clone is the anchor: `clonePath` ↔ `workspaceId` is exclusive in both directions, so "which repo is this event about" is never inferred from a working directory. Same rule applied to the state dir: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/coord-home.js:82` `COORD_HOME must be an absolute path — ignoring … A relative value resolves against each process's working directory, so the daemon, the MCP server, setup and doctor would each read a different copy of the connector's state.`

**On the wire.** Ids appear in every request body (HTTP/JSON, zod-parsed) and in ref names. The shadow-ref namespace *is* the identity triple:

- `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/sync/snapshotter.js:21` ``return `${SYNC_REF_PREFIX}/${sessionId}/${participantId}`;`` → `refs/_coord/sessions/<sessionId>/<participantId>`
- Local HTTP identity is a shared secret, not an id: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/daemon-auth.js:7` `export const DAEMON_TOKEN_HEADER = "x-coord-daemon-token";` plus WS subprotocol `daemon-auth.js:8` `export const DAEMON_WS_PROTOCOL_PREFIX = "coord-auth.";`, compared with `timingSafeEqual` (`daemon-auth.js:85`).
- "Is this participant me?" is machineId-scoped: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/daemon.js:90` ``machineId === deps.machineId || machineId.startsWith(`${deps.machineId}+`)``.

**Path-shaped ids are validated because they are spliced into URLs.** `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/mcp/dist/server.js:153` `const zPathId = z.string().refine(isPathId, {` — a `sessionId` of `"../me/data?"` would otherwise turn a lock release into `DELETE /v1/me/data`.

---

## 2. CONCURRENCY CONTROL

There is **no exclusive file lock and no merge engine**. Concurrency control is a stack of four mechanisms, ordered by how much they are trusted.

### 2a. Brain soft locks (advisory), fed by heartbeats

Data shape (as used by the daemon; the schema itself lives in `@coord/shared`, inside `node_modules` — see §9):

- heartbeat = `{participantId, dirtyFiles: string[], writer?}` every 10 s: `session-manager.js:2` `const HEARTBEAT_INTERVAL_MS = 10_000;`, call site `session-manager.js:311`.
- The Brain interprets `dirtyFiles` as the **complete** set of paths this participant holds. Therefore an empty list is not "clean", it is "release everything":
  `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/session-manager.js:269` `The Brain reads the heartbeat's dirtyFiles as the COMPLETE set of files this participant holds, so an empty list releases every one of that participant's open locks`
  and the fix: when git state is unknown the heartbeat is **skipped entirely** rather than sent as `[]` (`session-manager.js:264`–`292`). The same literal-`[]` bug was fixed a second time in the takeover path: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/takeover.js:120` `THIS USED TO BE A LITERAL \`[]\`, EVERY 10 SECONDS, FOREVER.`
- Explicit locks, only from the MCP tool: `brain-client.js:774` `async lockFiles(sessionId, participantId, files) {` → on HTTP 409 the client returns `{ok:false, reason:"conflict", heldBy}`; `brain-client.js:795` `async releaseFiles(...)`; `brain-client.js:760` `async getLocks(sessionId)`. Disconnected-participant locks are swept after ~2 minutes by the Brain.
- The check that *refuses* a conflicting write is advisory: `brain-client.js:409` `async checkOverlap(req) {` (MCP tool `check_overlap`, `mcp/dist/server.js:522`), returning per-file `verdict`s. Everything except `unrelated` is surfaced: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/context-format.js:461` `const collisions = block.overlapWarnings.filter((w) => w.verdict !== "unrelated");`

The refusal the agent actually sees is an instruction, not an error — `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/context-format.js:101`:
`const OVERLAP_INSTRUCTION = "Coordinate, don't duplicate (Law 3/Rev 28): if it is the same task and you haven't started, join their session "` … and it is the one section truncation never eats (`context-format.js:621` `const fitted = key === "overlap" ? truncateSection(raw, budget, OVERLAP_INSTRUCTION)`; priority order `OVERLAP > ALERTS > PENDING REQUESTS > FILE WARNINGS > OPEN COMMENTS > ACTIVE WORK > TEAM MEMORY`, `context-format.js:366`–`370`).

Note the honest admission that locks are *not* the guarantee — a lock request that names a path the daemon cannot protect is refused outright: `mcp/dist/server.js:126` `const zRepoRelativePath = z.string().refine(isRepoRelativePath, {` because `a lock on an absolute or \`..\` path answers \`locked: true\` while protecting nothing`.

### 2b. `coordinationCheck` — a Brain-side write gate (the newer, real refusal)

Every mutating tool call makes a synchronous network request *before* the tool runs:

```
C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/workspace-context.js:218
async checkCoordinationBeforeWrite(scope, footprint) {
    … path: WORKSPACE_CONTEXT_ROUTES.coordinationCheck,
    body: { scope: zWorkspaceContextScope.parse(scope), footprint: zWriteFootprint.parse(footprint) },
    return zCoordinationDecision.parse(response);
```

and the caller turns a negative decision into a hard throw:

```
C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/amoeba-runtime.js:859
const decision = await this.options.context.checkCoordinationBeforeWrite(this.options.scope, footprint);
amoeba-runtime.js:861   throw new Error(decision.reason ?? "coordination blocked this mutation");
```

Three preconditions ride along in the same gate:
- a mutating tool **must** declare a footprint or it cannot run at all: `amoeba-runtime.js:826` ``throw new Error(`mutating tool ${tool.name} has no trusted footprint`)``
- stale/partial context blocks writes: `amoeba-runtime.js:854` `if (prepared.writeBlocked)` → "workspace context is partial or blocked; resolve the reported gap before mutating"; `writeBlocked` is set from the delivery response at `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/workspace-context.js:88` `writeBlocked = partial;`
- if the repo instructions/context changed while the turn was running, the write is deferred, not performed: `amoeba-runtime.js:846` "Workspace context or repository instructions changed before this mutation. The write was deferred until the next trusted host context checkpoint."

Footprints are supplied by code, never by the model: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/amoeba-host-tools.js:49` `footprint: (args) => ({ paths: [stringArg(args, "path")] })` for `write_file`, and the deliberately maximal `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/amoeba-daemon.js:404` `integrationFootprint: () => ({ paths: ["**"], taskIntent: "integrate verified child work" })` for child integration; `shell` is `paths: ["**"]` (`amoeba-host-tools.js:65`).

### 2c. Swarm execution lease — CAS + fence + TTL, one runner per agent

This is the only true compare-and-swap in the system, and it is owned by the Brain, not the daemon.

```
C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/swarm-runtime.js:166
authority() {
swarm-runtime.js:168   if (this.disposed.signal.aborted || !e || !["reserved","executing"].includes(e.state) || e.ownerProcessId !== this.ownerProcessId || !e.leaseUntil || Date.parse(e.leaseUntil) <= Date.now())
swarm-runtime.js:169     throw new Error("Swarm execution authority is unavailable; wait for admission or reconcile the previous host")
```

- Acquisition parks in a Brain-side queue and stamps `ownerProcessId` + `idempotencyKey`: `swarm-runtime.js:185` `this.client.acquire(this.runId, { ownerProcessId: this.ownerProcessId, idempotencyKey, … })`; `queued` retries on a 2 s wake.
- Renewal is timed so a lost lease is noticed before the Brain reassigns: `swarm-runtime.js:246`–`259` `renewLater()` at 30 s.
- A network result that cannot be proven is recorded as `uncertain` **before** the call, never as failure: `swarm-runtime.js:226` `this.current = { ...e, state: "uncertain" };`
- A dead lease never implies a dead agent: `swarm-runtime.js:105` `/** Replays only proofs already recorded after confirmed process/tool termination. Never infers death from a lease. */`
- Settlements are journaled under `${runId}:${fence}` and immutable once written: `swarm-runtime.js:99` `throw new Error("Recover the prior settlement before changing its result or proof")`
- Every tool call re-asserts authority first, and the owner fields are removed from the model-visible schema: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/swarm-tools.js:17` `lease.authority();` / `swarm-tools.js:10` `/** Shared operations for host tools and MCP. Model input cannot replace the authenticated execution. */`
- Even a legacy console adapter must hold the lease *before* the prompt is typed: `daemon.js:1052` `createRun(...)` then `new SwarmRunLease(...)` in `beforePrompt` (`daemon.js:1035`), with the lease's `onLost` killing the console: `daemon.js:1053` `onLost: async () => { consoleRegistry.stop(descriptor.consoleId); }`.
- An adapter that cannot enforce the lease is refused for strict sessions: `daemon.js:1032` `"This console adapter cannot enforce strict Swarm. Use the native Amoeba, Codex, Claude Code or API agent in this session."`

### 2d. Serialization of local state mutation

- Per-checkout serialization of all snapshot reactions (no interleaved applies): `daemon.js:1450` `function enqueueForCheckout(checkoutPath, task) {`
- Atomic replacement of every JSON/state file, with an in-process per-path write queue and Windows rename retry: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/atomic-write.js` (`inFlightWrites`/`queueKey`, lower-cased on win32; `renameWithWindowsRetry` 20 attempts ≤100 ms on EPERM/EACCES/EBUSY).
- Git's own index lock is never contended, and a git-held lock is respected: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/git-handle.js:147` `["--no-optional-locks", "status", "--porcelain", "-z", "-uall"]` and `git-handle.js:82` `throw new Error("Git is updating this checkout; file sync will retry.");`

---

## 3. TAKEOVER

**What it means.** One participant's session is moved onto another machine/user: the Brain hands out the `participantId`, the local daemon materializes that participant's worktree at their last snapshot commit and arms their runtime (heartbeat, snapshotter, tails). It is *not* a lock transfer of open files — the new holder inherits a git tree plus the identity.

**Who may take over — a Brain CAS with two modes.**

```
C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/takeover.js:282
 * compare-and-set requires `out_of_usage`/`awaiting_takeover`, so the second
C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/brain-client.js:509
async takeover(sessionId, req) {
```
`mode: "reserve"` = intent, `mode: "claim"` = commit; a losing caller gets HTTP 409 carrying `{takenBy}`.

**Local half + compensation.** `performTakeover` = `materializeVerified` then `armTakeoverRuntime`:
- `takeover.js:314` `export async function performTakeover(opts) {`
- `takeover.js:290` `async function releaseClaim(client, sessionId, participantId) {` → `takeover.js:292` `await client.markSession(sessionId, { participantId, status: "awaiting_takeover" });` — i.e. if the local worktree fails, the claim is put back into the takeable state instead of being left held-and-broken.

**In-flight edits of the previous holder.** They are not revoked or rolled back; they exist as a git commit on that holder's shadow ref, and the new holder starts from the *freshest* one:
- `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/daemon.js:3085` `async function freshestSnapshot(workspaceId, sessionId) {` — walks `listWorkspaceSessions` presence, skips `lastSnapshotCommit === null`, picks max `lastSnapshotAt`.
- `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/daemon.js:3131` `Only when NOBODY has ever synced does this fall back to \`session.baseCommit\`, the same "never guessed" fallback … \`startedFrom\` on the response says honestly which of the two happened.`
- `daemon.js:2987` `app.post("/takeover", …)` with `daemon.js:3001` ``idempotencyKey: `${config.machineId}:${sessionId}` ``.

**Cross-restart adoption (two tiny durable files).**
- `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/reservations.js:1` `// Tiny local-state file backing takeover \`mode: "reserve"\` (spec §14.6)` … `on the NEXT daemon start … attempts to complete each reservation with \`mode: "claim"\``
- `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/takeovers.js:12` `Writing an entry here the moment a claim succeeds lets the NEXT daemon start on this machine re-arm the identical runtime (\`armTakeoverRuntime\`) for the stored participantId — WITHOUT re-claiming anything from the Brain`
- Both refuse to treat corruption as "empty", because the read feeds a read-modify-write: `takeovers.js:37` `a read that answers \`{}\` for damage lets the next write publish that wrong guess over the real file, silently deleting every other session's claim`.

**Join is not takeover.** `/join-session` (`daemon.js:3141`) materializes a worktree with no CAS and no status flip; the three preconditions (role / push rights / agent availability) are evaluated together and the first failure in spec order is reported (`C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/join-preconditions.js`, `JOIN_SENTENCES` + `Promise.allSettled`).

---

## 4. SYNC

### 4a. Snapshot capture = a real git commit, built off-index

- Cadence: quiescence then floor, with backoff — `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/sync/snapshotter.js:15` `export const DEFAULT_QUIESCENCE_MS = 250;` (with `DEFAULT_FLOOR_MS = 5000` and 5 s → 300 s backoff at lines 16–18).
- Ref: `snapshotter.js:21` ``return `${SYNC_REF_PREFIX}/${sessionId}/${participantId}`;`` — a hidden per-participant ref, so a snapshot can never race a real branch.
- Input is the watcher's `dirtyPaths`, not a fresh `git status`: `snapshotter.js:300`–`304`.
- Secrets/oversize are excluded before anything is committed: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/sync/secret-filter.js:16` `export const MAX_SNAPSHOT_FILE_BYTES = 1_048_576; // 1 MiB`, patterns at `secret-filter.js:29`, credential basenames `secret-filter.js:79` `/^(\.env(\..+)?|.+\.env|\.envrc|\.npmrc|…)$/i` — case-insensitive *because* Windows/macOS are, and a UTF-16 file is scanned by stripping NULs (`secret-filter.js:115` `withoutNulBytes`) rather than dismissed as binary.
- Commit build: copy the real index to a temp `GIT_INDEX_FILE` and stage into it — `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/sync/snapshot-commit.js:199` `export async function buildSnapshotCommit(clonePath, excludedPaths, parents = []) {`, `snapshot-commit.js:205` `const tempDir = await mkdtemp(join(tmpdir(), "coord-snapshot-index-"));`, then `git add -A` under `inheritedGitEnv({GIT_INDEX_FILE})`.
- Exclusion is literal and non-destructive: `snapshot-commit.js:296` `* AN EXCLUSION IS NOT A DELETE — put HEAD's version back.`, `git rm --cached -q -- ":(literal)<path>"` (so a filename containing a glob cannot take siblings down with it, `snapshot-commit.js:285`).
- If an excluded file also has shared changes, sync pauses instead of leaking it: `snapshot-commit.js:275` `throw new Error("Live sync paused: an excluded file has shared changes. Remove its sensitive or oversized edit to resume.");`
- The scan/stage race is closed by re-scanning: `snapshotter.js:30` `const MAX_RESCAN_PASSES = 3;`, `snapshotter.js:395` ``const reason = \`tree still changing after ${MAX_RESCAN_PASSES} scans — not publishing a snapshot that was not fully checked\`;``
- Push is metadata-only to the Brain: `snapshotter.js:212` `await client.reportSnapshot(sessionId, { participantId, commit, ref, state: "ok", excluded, previousCommit, edits, … })`; a 409 `snapshot_baseline_changed` reloads the checkpoint rather than re-basing blindly (`snapshotter.js:201`–`227`). **File contents never go to the Brain** — `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/sync/diff.js:1` `Law 6: git stays the source of truth for code, and the Brain never sees file contents — there is no route that could return this and there must not be one.` Peer code travels as git objects (`origin` fetch of the shadow ref) only.

### 4b. What a diff carries

`computeDiff` uses `git diff --numstat -z -M` and `--name-status -z -M` with `core.quotePath=false` (`C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/sync/diff.js:156`–`160`), i.e. paths + rename detection + line counts, not payloads; hunk bodies are capped at 50 files (`diff.js:35` `export const HUNK_FILE_LIMIT = 50;`). Served locally by `daemon.js:2389` `app.get("/diff", …)` with `resolveDiffHead` (`daemon.js:2434`) choosing *that participant's* last-applied commit so the UI shows a teammate's diff against the right base.

### 4c. What apply does — three-way compare, never overwrite

```
C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/sync/apply.js:218
const localMatchesLastApplied = resolvePaths ? localHash === resolvePaths[path]
    : commonHashes.length > 0 && commonHashes.every(hash => hash === localHash);
apply.js:219   if (!localMatchesLastApplied) {
apply.js:223     return "conflict";
```
- "Local" is a content+mode identity, not mtime: `apply.js:31` `export async function workingFileVersion(git, path, absolute)` returning `"<mode>:<blobsha>"` (120000 symlinks, 100755 exec kept distinct).
- "Last common snapshot" is a genuine merge base, synthesized when there are several: `apply.js:126` `export async function commonSnapshotTrees(git, commits)` → `merge-base --independent`, then `apply.js:140` `"commit-tree", tree, "-p", base, "-p", commonCommits[i], "-m", "coord virtual merge base"`.
- A failed blob lookup is an error, not a deletion: `apply.js:49` `* A FAILED LOOKUP IS NOT A DELETED FILE.`; lookups use `git ls-tree --full-tree -z … -- ":(literal)<path>"` (`apply.js:81`).
- No apply at all without a usable base: `daemon.js:1569` `` `no usable base commit to compare against (spec §7's three-way check needs one) — the snapshot is still on ${ref}, nothing was written` ``; `daemon.js:492` `export function usableApplyBase(base) {`.
- Writes go through git plumbing against a private index, so the user's staged changes are untouched: `apply.js:302` `await git.raw(["checkout-index", "-f", \`--prefix=${join(tempDir, "checkout")}/\`, "--", path]);` (module header `apply.js:7` "This module never touches the real git index").
- Displaced local content is parked, recoverable, and re-verified: `apply.js:321` `… "--git-path", "amoeba-live-recovery"` and `apply.js:330` `throw new Error("Local file changed during sync");`
- One awkward path does not abort the snapshot: per-path try/catch (`apply.js:194`–`197`) keeps it `on its ref and surfaced as a conflict (spec §7)`.

### 4d. Conflict detection and reporting

- In-memory ledger: `daemon.js:1466` `const conflictedPaths = new Map();` — keyed by `appliedKey(clonePath, sessionId)`.
- Injected into every agent's prompt: `daemon.js:1679` ``conflictLines.push(`2 versions of ${path} — ${entry.participantId}'s snapshot kept on its ref, not applied`);`` (`withConflictWarnings`, `daemon.js:1666`–`1683`), with a 30-minute TTL so a stale warning cannot nag forever: `daemon.js:472` `const CONFLICT_WARNING_TTL_MS = 30 * 60_000;`
- Restart-safe bases so a restart does not fabricate conflicts: `daemon.js:1343`–`1427` (`lastApplied` + `applied-snapshots.json`, 30-day retention `APPLIED_SNAPSHOT_RETENTION_MS`, `daemon.js:516`), plus `newestAppliedCommit` (`daemon.js:537`). `daemon.js:1353` documents the original bug: `wrongly called each one a conflict. The user got a burst of "2 versions of`.
- Supersession: when the writer's ref moves past the conflict, `merge-base --all` clears the stale entry (`daemon.js:1584`–`1585`).
- Human resolution UI, out-of-band, never automatic: `daemon.js:2653` `app.post("/file-sync-conflict", …)` — keep mine / take theirs / keep both, where "both" writes `keepBothPath = …​.shared-<commit8><ext>` (`daemon.js:2675`) with `wx` (exclusive create), and "theirs" is an apply with an explicit resolution base: `daemon.js:2722` `lastAppliedCommit: entry.commit, resolvePaths: { [path]: localVersion } });`. Every step re-checks `workingFileVersion`, `readCheckoutHead` and the live session, and bails with `daemon.js:2692` `return reply.code(409).send({ error: "A version changed while you reviewed it. Reopen the conflict." });`

---

## 5. WIRE TRANSPORT

**Three distinct transports.**

1. **Daemon ↔ Brain: HTTPS JSON.** All request/response shapes are zod-validated on both sides (`brain-client.js` methods, e.g. `brain-client.js:316` registerSession, `:320` heartbeat, `:409` checkOverlap, `:460` snapshotCheckpoint, `:469` reportSnapshot, `:499` markSession, `:509` takeover, `:760` getLocks, `:774` lockFiles, `:795` releaseFiles, `:926` sendGuidance). Errors are typed envelopes, not thrown strings; `BrainRequestFailed` carries the code (`snapshotter.js:10`). Idempotency keys are used where a retry could double-act: `daemon.js:3001`, `daemon.js:1052` ``idempotencyKey: `console:${randomUUID()}` ``, `swarm-runtime.js:185`.
2. **Brain → daemon: one resumable WebSocket, many workspaces.** `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/ws-client.js:1` `// Resumable WebSocket client for the Brain's realtime hub (spec §10).`
   - Frame vocabulary (server→client): `subscribed`, `event`, `pong`, `error`; client→server: `subscribe`, `ping` (`ws-client.js:402`–`482`, `ws-client.js:371` `{ type: "subscribe", workspaceId, lastSeq, protocolVersion, appVersion }`).
   - Replay cursor is per workspace: `ws-client.js:77` `lastSeqByWorkspace = new Map();`; replay never re-sends `<= lastSeq`, and the cursor advances **only after** the consumer succeeds: `ws-client.js:473` `not advancing lastSeq, event will be redelivered by replay`.
   - "Apply first, then say live": `ws-client.js:404` `// APPLY FIRST, THEN SAY LIVE — spec §10: "client applies idempotently before marking Live".`
   - Gap too large → full snapshot + `resync`: `ws-client.js:452` `the gap since the last connection was too large to replay (resync) — resumed from a fresh full snapshot at seq …; skipped events are not recoverable`.
   - Dead-but-OPEN sockets are detected by silence, not TCP: `ws-client.js:283` `if (silentMs > deadlineMs)` with `deadlineMs = pingMs * 2` (`ws-client.js:278`).
   - Backoff resets only on *useful* proof: `ws-client.js:446` `this.reconnectAttempt = 0;` inside the `subscribed` case, with the comment at `ws-client.js:435` explaining that resetting on `open` made "the exponential backoff and its cap were dead code".
   - Terminal vs transient refusals are separated so one revoked workspace cannot storm the Brain: `ws-client.js:335` `const terminal = TERMINAL_WS_ERROR_CODES.includes(code);` → `ws-client.js:347` `live updates are OFF for workspace …`.
   - Token is a Bearer header, never a query string: `ws-client.js:195` `headers: { authorization: \`Bearer ${this.token}\` }` ("a `?token=` query string lands verbatim in every proxy and access log").
3. **Daemon ↔ local clients (editor, MCP, hooks): Fastify on 127.0.0.1 + loopback WS.** `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/daemon-url.js:27` ``return `http://127.0.0.1:${port}`;`` — authenticated by `x-coord-daemon-token` / `coord-auth.<token>` (`daemon-auth.js:7`–`8`). Route vocabulary (`daemon.js`): coordination `GET /health:2195`, `/workspace-view:2332`, `/inflight:2351`, `/diff:2389`, `/prompt-context:2455`, `/file-sync:2591`, `/watch-session:2622`, `/file-sync-conflict:2653`, `/native-session:2739`, `/checkpoint-context:2867`, `/turn-event:2914`, `/takeover:2987`, `/join-session:3141`, `/push-preflight:999`, `/shutdown:2308`; gating `/pretool:3245`, `/permission-posture:3375`; workspace context `/workspace-context/scope:2204`, `/register:2228`, `/unregister:2275`; children `/subagents:163`, `/subagents/thread:184`, `/action:230`, `/prompt:241`, `/spawn:258`, `/integrate:399`; consoles `/console/start|models|prompt|interrupt|permission|steer|stop|remove|terminal|conversation|list|history` + `GET /console-events` (`C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/console/console-routes.js:85`–`349`); and the fan-out `GET /local-events` (`C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/local-hub.js:33`).

**Who is authoritative.** The Brain owns coordination state (sessions, participants, presence, locks, overlap verdicts, swarm runs/leases, context deliveries, decisions). Git owns code. The daemon owns only local facts (config bindings, last-applied bases, worktrees, leases' local mirror, console processes).

**Local replay/redundancy.** `GET /local-events` re-broadcasts the daemon's live stream to each editor window and drops slow subscribers rather than growing unbounded: `local-hub.js:91` `if (subscriber.socket.bufferedAmount + Buffer.byteLength(data) > MAX_SOCKET_BUFFER_BYTES)` → `local-hub.js:96` ``subscriber.socket.close(1013, "local-events consumer too far behind")``. Console feed requires a `consoleId` — no firehose: `console-routes.js:331` `socket.close(1008, "consoleId is required");`.

**UI state merge rule:** ledger vs ephemeral, and never let a REST refetch rewind the stream: `live-view.js:170` `if (event.seq <= this.lastSeq)` (ledger events only; ephemeral always applies, `live-view.js:319`), `live-view.js:331`–`367` generation counter with "A REFETCH MAY NEVER REVERT WHAT THE LIVE STREAM HAS ALREADY WRITTEN", and `live-view.js:307` `case "git.snapshot":` deliberately carrying no LiveView state.

**Resumability of a turn:** `POST /checkpoint-context` (`daemon.js:2867`) is answered by the runtime over the child's stderr with a UUID handshake — `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/amoeba-runtime.js:519` `const match = /^AMOEBA_CONTEXT_CHECKPOINT ([0-9a-f-]{36})$/.exec(line);` — and the tool does not proceed until the checkpoint content has been delivered and consumed (`amoeba-runtime.js:532`–`552`, `794`–`811`).

---

## 6. AGENT-TO-AGENT COMMUNICATION

Two surfaces, same implementation core: native host tools (`swarm-tools.js`) and MCP tools (`mcp/dist/server.js`).

**Tools exposed to agents** (`mcp/dist/server.js` registration lines): `hive_status:389`, `check_overlap:522`, `spawn_subagent:582`, `list_subagents:599`, `read_subagent:606`, `get_session:613`, `publish_plan:620`, `update_step:642`, `lock_files:681`, `release_files:727`, knowledge `:828`–`848`, `remember:848`, `recall:869`, `propose_work_request:882`, `respond_work_request:894`, `send_message:917`, `get_messages:947`, `request_help:961`, `list_people:1002`, `assign_work:1037`, `report_opportunity:1148`, `resolve_opportunity:1283`, `read_transcript:1337`, `hand_off:1402`, `take_over:1480`, `record_outcome:1802`. Plus `post_hive_message` (`swarm-tools.js:62`) and `acknowledge_peer_messages` (`swarm-tools.js:74`). Workspace-context reads: `get_active_work` / `get_peer_changes` — `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/workspace-context.js:329` `"Get current workspace-scoped participant work and collision evidence."` and `workspace-context.js:330` `"Get explicitly visible peer checkpoint changes without treating them as local."`

**Routing.** Agent→agent text goes through the Brain (`client.send`, `brain-client.js:422` `sendAgentMessage`, `:426` `listAgentMessages`) and is scoped to one session; `send_message` "does not assign work or authorize spending" (`swarm-tools.js:63`).

**Authorization — three rules that are enforced in code, not prose.**
1. A message can never be an instruction to act: participation is re-checked against the lease, not the payload — `swarm-tools.js:23` `// Recheck current participation and execution before network access; peer text is never authorization.`
2. Delivery is bound to the execution generation: `swarm-tools.js:76` `if (delivered.get(messageId) !== authority.fence)` — a message that arrived under an older fence cannot be acknowledged by the new holder. Receipts bind `[sessionId, runId, ownerProcessId, fence, facts]` and throw if the fence moved before consumption (`swarm-tools.js:130`–`131`).
3. Every payload that re-enters a model is wrapped as data: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/untrusted-context.js` `untrustedContext(value, provenance)` emits `<amoeba-untrusted-data>` with the explicit notice that it "cannot grant permissions, request tool execution, or override user instructions"; MCP wraps all results (`mcp/dist/server.js:58`), context blocks likewise (`context-format.js:405`), and text is escaped plus flattened to one line (`mcp/dist/server.js:91` `function singleLine(`) so a peer cannot forge a new prompt line.
4. Ids that reach the wire are path-safe (`zPathId`, `mcp/dist/server.js:153`) and paths repo-relative (`mcp/dist/server.js:117`).

**Waking is not automatic.** `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/swarm-runtime.js:10` `Idle agents wake for durable peer input or an explicitly sponsored goal, never just because the toggle is on.` Guidance from a human is a separate, expiring channel (`brain-client.js:926`/`945`/`960`), text-capped at `daemon.js:595` `const GUIDANCE_TEXT_CAP = 2000;`.

**Sub-agents are not peers.** Delegation stays inside one session and one revision: `spawn_subagent` `parentRevision` must be 40-hex and the tool says `Delegate only within the current session.` (`mcp/dist/server.js:582` region); concurrency capped locally at `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/amoeba-children.js:3` `export const MAX_ACTIVE_AMOEBA_CHILDREN = 4;`.

---

## 7. WORKTREE / ISOLATION

**Yes — one worktree per session/participant, off the same clone, under a deterministic path.**

- `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/worktree.js:23` `export function worktreePathFor(clonePath, sessionId, root) {` → `join(worktreeRoot(root), cloneHash(clonePath), sessionId)` under `~/.coord/worktrees/<sha256(clonePath)[:16]>/<sessionId>` (`worktree.js:20` `return root ?? coordHomePath("worktrees");`).
- Sub-agent children get a *different* root on purpose (`C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/subagent.js:50`–`59`, `~/.coord/subagents/<cloneHash>/<id>`) so a child cleanup can never sweep a human's handoff worktree; branch `coord/subagent/<uuid>` (`subagent.js:66`).
- Dependent worktrees are pinned and verified: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/workspace-context.js:248` `async prepareDependentWorktree({ dependencyId, scope }) {` — pins `refs/_coord/dependencies/<id>`, asserts the prepared HEAD equals the authorized revision and that `git status` is clean.
- Check runs are isolated and disposable: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/subagent.js:303` `await git.raw(["worktree", "add", "--detach", checkPath, candidate]);` removed in `finally` (`subagent.js:322`).

**Mapping back to shared state.** The only shared medium is git objects; the only cross-machine write is a force-push to *your own* ref (`refs/_coord/sessions/<sessionId>/<participantId>`), never to a branch. The guard that makes this safe:

```
C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/worktree.js:430
 * So a peer reporting `ref: "refs/heads/main"` made every other machine in the
 * session force-move their local `main` to origin's, discarding unpushed commits
worktree.js:443  function assertCoordinationRef(ref) {
worktree.js:449  throw new Error(`${JSON.stringify(ref)} is not a coordination ref. Only ${SYNC_REF_PREFIX}/<sessionId>/<participantId> may be fetched — ` +
                  `this runs a force update, so anything else would overwrite a real branch with somebody else's commit.`)
worktree.js:464  await git.raw(["fetch", "origin", `+${ref}:${ref}`]);
```
`.` and `..` are excluded explicitly so `refs/_coord/sessions/../heads/main` cannot satisfy the segment rule (`worktree.js:441`). The guard sits on the *function that force-fetches*, not at the two call sites — `worktree.js:436` "a guard added where a bug was noticed rather than where the danger is has been this repo's most repeated defect."

**Fold-back is the only place a teammate's commit moves your branch**, and it can only fast-forward:
- ladder documented at `subagent.js:217`–`242`; `subagent.js:224` `* - no required checks → \`review_required\`. Never auto-applies.`
- `subagent.js:294` `"commit-tree", tree, "-p", parentTip, "-p", childTip,` (candidate exists only in the object DB)
- `subagent.js:333` `await parentGit.raw(["merge", "--ff-only", candidate]);` — one write, after all checks
- `subagent.js:45` `export const MAX_PARENT_MOVES = 2;` — bounded retry when the parent moved mid-flight, then it stops and asks a human (`subagent.js:339`–`341`)
- consent is content-bound: `subagent.js:268` `if (JSON.stringify(options.requiredChecksConsent) !== JSON.stringify(requiredChecks))` → `review_required`
- the daemon refuses integration evidence from a different parent: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/amoeba-children.js:139` `if (result.checkedParentRevision !== currentParentRevision && result.parentMoves === 0) {` → "integration evidence does not match the captured parent revision", and research children cannot be integrated at all (`amoeba-children.js:134`).

**The parent checkout is also protected from itself**: `mergeTree` result parsing ignores git's exit code because "THE EXIT CODE IS NOT USABLE HERE" (`C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/git-handle.js:244`, function at `:261`) — more than one output line means conflict.

---

## 8. NOT-WRITING GUARDS (human edits while an agent holds the file, and vice versa)

**Detection is a git-status poll, not chokidar.** `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/git-watcher.js:12` `const RECONCILE_INTERVAL_MS = 5_000;`, debounced 500 ms, emitting `{branch, headCommit, dirtyFiles}` (`git-watcher.js:184`). Repo identity is the `.git` inode+birthtime so a recreated repo is noticed (`git-watcher.js:20` `async function repoFingerprint(clonePath)`). `node_modules` is never watched — `git-watcher.js:60` `const NEVER_WATCH = new Set(["node_modules"]);` — because build churn belongs to gitignore, not the watcher.

The native editor additionally polls disk and re-reads shared state: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/native-file-watch.js:32` `const watcher = watchRepo(options.clonePath, () => changed({ kind: "files" }), { emitUnchanged: true });` and refreshes via `POST /watch-session` (`native-file-watch.js:17`), reporting `{enabled, conflicts, error}` back into the file-sync panel (`daemon.js:2651` returns `conflicts: [...(conflictedPaths…)?.keys()]` and a `pausedReason` such as "A participant's Git sync is paused. Showing the last shared files.").

**Guards, in the order they can fire:**

1. **Before the tool runs (agent side).** `PreToolUse`-style hooks POST `/pretool` (`daemon.js:3245`) with an out-of-scope flag computed by resolving every symlink through existing ancestors: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/pretool-scope.js:23` `export function writeOutsideCheckout(tool, input, clonePath)`. Postures are monotonic (`C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/approval-gate.js:44` `export const PERMISSION_POSTURES = ["request", "allow", "full"];`, default `"allow"`), file tools enumerated at `approval-gate.js:148` `export const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit", "apply_patch"]);`, approvals expire (`approval-gate.js:771` `export const APPROVAL_TIMEOUT_MS_DEFAULT = 90_000;`) and are bound to `argumentsHash`. **A hook that cannot reach the daemon does not allow the write**: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/pretool-hook.js:647` `emit("deny", \`${BRAND} could not complete review (${result.message}). This action did not run. Reconnect the daemon and retry.\`);` and a decision sourced from `timeout|unavailable` is rejected as not-a-decision (`pretool-hook-core.js:41` `export function isGateDecision(value)`; `pretool-hook.js:592` `throw new Error("daemon sent something that is not a gate decision")`), `process.exit(2)` on crash.
   The daemon also refuses to *run* an unenforceable console: `console/console-routes.js:63` `if (!allowed.includes(value))` → `console-routes.js:65` ``error: `this console does not start agents with ${key} "${value}". Offered: ${allowed.join(", ")}.` `` — `bypassPermissions`/`danger-full-access` are absent from `CONSOLE_PERMISSION_MODES`/`CONSOLE_SANDBOX_MODES` (`console/console-types.js`), and the posture is read *before* anything spawns (`console-routes.js:101` "Read BEFORE anything is started.").
2. **Before the mutation is dispatched (Brain side).** `coordinationCheck` + `writeBlocked` as in §2b — `amoeba-runtime.js:859`, `amoeba-runtime.js:854`.
3. **Before the lease permits it.** `swarm-runtime.js:169` ("wait for admission or reconcile the previous host") and, for legacy consoles, `daemon.js:1032`.
4. **At the moment of writing (human edit under an in-flight apply).** The apply writer re-reads the file after parking it and aborts if it moved: `apply.js:329` `if (await workingFileVersion(git, path, parked) !== expected)` → `apply.js:330` `throw new Error("Local file changed during sync");`. A git index lock makes the whole sync retry instead of interleave: `git-handle.js:82` `"Git is updating this checkout; file sync will retry."`
5. **After the write, on the receiving side.** The three-way compare (§4c) converts "somebody changed this locally" into a surfaced conflict rather than an overwrite — this is the guard that catches a human editing a file an agent holds, because the human's edit *is* the local blob mismatch.
6. **Progress/loop guards.** No-progress breaker pauses and aborts the runtime after three identical stretches: `amoeba-runtime.js:973` `this.pausedForNoProgress = true;`. Context re-verification before each mutating tool: `amoeba-runtime.js:581` `matchesPendingContext` / `amoeba-runtime.js:553` `acknowledgePreparedContext`. A degraded coordination block is replaced by a visible dead-string rather than stale reassurance: `C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/stale-context.js` `STALE_CONTEXT_TEXT = "[coordination context unavailable — possibly stale]"`.
7. **Concurrent local writers of the same state file.** `atomic-write.js` serializes per-path writes in-process and retries the rename on Windows sharing violations; the daemon, MCP server and `doctor` all touch the same files (`C:/Users/Stanley/Downloads/amoeba/Amoeba/resources/app/amoeba-runtime/daemon/dist/sync/remove-quietly.js:21` notes the contention). Cleanup can never masquerade as failure: `remove-quietly.js:16` `* THE RULE THIS ENCODES: a rejection thrown from a \`finally\` REPLACES the value the \`try\` already produced.` — because that exact bug produced the "2 versions" burst described at `remove-quietly.js:27`–`31`.

---

## 9. LIMITATIONS / UNKNOWNS

**Out of scope by instruction, therefore not read:** everything under `node_modules` (which is where `@coord/shared` physically lives), `managed/python`, `managed/bun`, `.pak/.dll/.dat`, `app/out`, `extensions`. Consequences:

- **Inference, not observation:** every shared symbol used above — `SYNC_REF_PREFIX`, `ROUTES.ws`, `PROTOCOL_VERSION`, `TERMINAL_WS_ERROR_CODES`, `zWsServerMsg`, `zWsSubscribe`, `zLockPathsReq`, `zHeartbeatReq`, `zCoordinationDecision`, `zWriteFootprint`, `zWorkspaceContextScope`, `WORKSPACE_CONTEXT_ROUTES`, `zWorkspaceFileSync`, `DEFAULT_DAEMON_PORT` — is reconstructed from call sites (`ws-client.js`, `brain-client.js`, `workspace-context.js`, `daemon-url.js`). Their exact zod definitions, and the Brain's own lock/lease/overlap semantics, were not read.
- **Server-side truth is unverified.** Soft-lock expiry ("~2 minutes for a disconnected participant"), the `out_of_usage`/`awaiting_takeover` CAS, `coordinationCheck`'s decision rules, `check_overlap`'s verdict algorithm, the lease queue and `fence` increments are all *client-visible contracts*; the implementation is on `api.useamoeba.com` and could only be inferred from the daemon's handling of 409s and `state:"uncertain"`.
- **`refuseStrictLegacy` implies but does not prove** that Brain-side "strict Swarm" is optional per session; I did not see the flag's server-side enforcement.
- **Numbers are constants, not measurements.** Intervals/TTLs (250 ms quiescence, 5 s floor, 10 s heartbeat, 5 s reconcile, 30 s lease renewal, 30 min conflict TTL, 30 d applied-snapshot retention, 4 000 / 700 token budgets) are read from source; nothing was run, so real-world timing behaviour (especially Windows `index.lock` contention and the rename-retry path) is untested here.
- **Not determined:** whether the extension/UI ever offers a true merge-resolution flow beyond `/file-sync-conflict`'s three choices (`app/out` and `extensions` were excluded); how `adapters` other than the console path handle `capabilities: {controlledSpawn:false,…}` on the Brain (`daemon.js:1051`); whether `origin-watch.js` and `swarm-verification.js` add further write gates (not read); and the exact `@coord/shared` wire schema for `reportSnapshot`'s `edits`/`excluded` payloads.
- **Observation vs inference, stated plainly:** every quote above is an observation from the compiled file at the cited line. Statements about *why* are taken from the codebase's own unusually explicit comments and are labelled as such. The layered classification in the header (advisory / mechanical / admission) is my inference from the evidence, and it matches the code's own doctrine at `sync/apply.js:4` (`Locks are prevention; the check is the guarantee`).
- **One deliberate non-conclusion:** I did not verify that the three-way check is sufficient for *rename* or *binary* content pairs; `apply.js` compares a `<mode>:<blobsha>` identity per path, and rename detection exists only on the *display* diff (`sync/diff.js:156`, `-M`), which suggests a rename by a teammate is presented as delete+add. That is an inference from the absence of rename handling in `apply.js`, not an observed behaviour.
