# I3 — the lane can actually be started: two workspace ids, one command, one real wire

**Plan file.** Written 2026-11-05 on `cp5.7-lane-manifest` at `c469b6e9`, after I2
(`docs/superpowers/plans/2026-11-05-i2-surfaces-on-the-wire.md`) closed its last task.
**Companions:** `AGENTS.md` (the rules), `nextsteps.md` (the state), `progress.md` (the record).

---

## 0. The defect this plan exists for

`codehaven.startLane` — the product's only path from a person to a running agent — fails on its
**first bridge call**, and it fails every time, on every machine. The reason is two id spaces that
were never joined:

- `apps/local-agent-bridge/src/workspace.ts:45` mints a **fresh random UUID** for each `--workspace`
  root, at bridge start: `const workspaceId = workspaceIdSchema.parse(randomUUID())`. Those ids are
  published in the handshake (`apps/local-agent-bridge/src/server.ts:563`) and are the only ids the
  bridge will accept (`server.ts:453` `approvedWorkspace`).
- `apps/desktop-extension/src/shell/activate.ts:1226` passes `session.workspaceId as WorkspaceId` —
  the **API tenant** workspace id — into `runLane`, and that one value is then used for both sides:
  `prepareLaneStart` sends it to `bridge.createWorktree` and `bridge.listWorktrees`
  (`session/worktree-provisioning.ts:153,166`) *and* to `client.attachLaneWorktree`
  (`worktree-provisioning.ts:240`), which is an API path parameter.

The two values are never equal, so the bridge answers `not_found` and the lane never starts. The
client method that would close the gap — `listWorkspaces()` (`bridge-client/client.ts:427,567`) — has
**zero production callers**, and the handshake's `workspaces` array is parsed and thrown away
(`client.ts:421`). The `as WorkspaceId` cast at `activate.ts:1226` is the tell: a cast standing where a
mapping should stand.

Nothing in the test suite catches this because every lane test supplies a fake bridge whose
`createWorktree` accepts whatever it is handed. The `opencode-bridge-live.ts` probe reads the bridge's
own published ids, so it never exercises the composition's id choice.

## 1. What "done" means for this plan

A checkpoint is closed by a bundle in `docs/evidence/` naming the command, its result, and what it does
**not** prove. This plan's gate (§6) is: the lane path is exercised over a **real bridge** and a **real
API** with the deterministic adapter, and the two workspace ids are shown to be two different values
that each reach the right side.

## 2. Global constraints (every task, non-negotiable)

- **AGENTS.md is the authority.** Biome is the only linter (`node node_modules/@biomejs/biome/bin/biome
  check --formatter-enabled=false .`), `node --test` is the only runner for `packages/` and `apps/`,
  dependencies are pinned exactly, source is ESM/`nodenext` with explicit `.ts` extensions on relative
  imports.
- **Never echo a rejected value.** A refusal names the phase and a fixed sentence — no path, no token,
  no server body, no provider text (AGENTS.md §5.3). Every new failure message in this plan is a
  `const` sentence, not an interpolated one.
- **A local process starts only through the bridge**, with an approval that names the exact
  `executable`, `args` and `cwd` (AGENTS.md §5.3). This plan must not weaken the approval gate or the
  closed environment allowlist.
- **No bridge-local absolute path may enter an API body** — the invariant stated at
  `session/lane-start.ts:26-33` and enforced by `worktree-provisioning.ts:187`. Splitting the ids must
  not become a way to smuggle `root` into a request.
- **A failing test is never weakened, skipped, or deleted to make a run green** (AGENTS.md §5.1). The
  expected Windows residue is unchanged: 1 timing failure in `agent-process.test.ts`, and 5 `psql`
  `ENOENT` failures when `DATABASE_URL` is set.
- **`tsc --build --force`, `tsc -p tsconfig.test.json`, `biome check --formatter-enabled=false .` and
  the unit suite must be green** (per the counts in §5) at every commit.
- **One implementation per rule.** There is already a canonical repository-identity normalizer in
  `packages/contracts` (`repository.ts`, decision 11) and one bridge address rule (`endpoint.ts`). Do
  not add a second of either.
- **Ponytail is active.** Ladder first: this plan's whole thesis is that the code needed already exists
  (`listWorkspaces`, `repositoryIdentity`, `GET /v1/workspaces/:id/repository`, `host.workspaceFolders`)
  and is simply not called. Any task that invents a new abstraction where one of those would do is a
  defect, not a design choice.

## 3. Interfaces decided here (so the tasks do not each re-decide them)

**I-1. The lane input carries two ids, named for the side that uses them.**

```ts
// session/lane-start.ts
export type StartLaneInput = {
  readonly bridge: WorktreeProvisionBridge;
  readonly client: Pick<ApiClient, "joinLane" | "attachLaneWorktree">;
  readonly accessToken: string;
  /** The control-plane workspace: every `client` call and nothing else. */
  readonly apiWorkspaceId: string;
  /** The bridge's own approved workspace: every `bridge` call and nothing else. */
  readonly bridgeWorkspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly laneId: LaneId;
  readonly label: WorktreeCreatePayload["label"];
  readonly baseCommit: WorktreeCreatePayload["baseCommit"];
  readonly providerId: ProviderId;
  readonly capabilities: AgentCapabilities;
};
```

There is no `workspaceId` field left in `StartLaneInput`, `PrepareLaneStartInput`, `RunLaneInput`, or
`createLaneAgentPort`'s input. Removing the ambiguous name is the point: a caller that has to choose
between `apiWorkspaceId` and `bridgeWorkspaceId` cannot pass the wrong one by not noticing.

**I-2. `LaneStartHandoff` carries both.** The handoff is what the producer posts events with
(`lane-run.ts:274-280`, an API call) and what the launch runs in (a bridge cwd). It must say which id
is which, so it gains `apiWorkspaceId` alongside the existing `workspaceId`, which is renamed
`bridgeWorkspaceId`.

**I-3. The resolution lives in one new module, `session/bridge-workspace.ts`, with one exported
function.** It is the only place that turns "the folder a person has open" into a bridge workspace id.

```ts
export type BridgeWorkspaceChoice =
  | { readonly ok: true; readonly workspaceId: WorkspaceId }
  | { readonly ok: false; readonly reason: "no_folder_open" | "no_matching_workspace" };

export const resolveBridgeWorkspace = async (
  bridge: Pick<BridgeClient, "listWorkspaces">,
  folderPath: string | undefined,
): Promise<BridgeWorkspaceChoice> => { /* … */ };
```

Matching is `path.resolve` on both sides and a **prefix** test (`root` is `folder`, or `folder` is
inside `root`), longest-root wins, so a nested checkout picks the more specific approval. It never
returns a path. `listWorkspaces` is already on the client interface; if the
`WorktreeProvisionBridge`-style narrow type needs it, add it to the narrow bridge type the shell passes,
do not widen the seam with anything else.

**I-4. The repository check uses the two things that exist.** `BridgeClient.repositoryIdentity`
(`bridge-client/client.ts:461`, command `git.identity`) yields the canonical identity for a bridge
workspace; `ApiClient` already reads the workspace's linked repository (`GET /v1/workspaces/:id/repository`,
`apps/api/src/server.ts:1416,2538`). A mismatch refuses before the join. No new normalizer, no new
route, no comparison of raw remote strings — the canonical form is already the contract's.

## 4. Tasks

### Task 1 — split the two workspace ids and resolve the bridge's from the bridge

**Files**
- `apps/desktop-extension/src/session/bridge-workspace.ts` (new, I-3)
- `apps/desktop-extension/src/session/lane-start.ts`, `lane-run.ts`, `worktree-provisioning.ts`,
  `agent-transport.ts` (I-1, I-2)
- `apps/desktop-extension/src/shell/activate.ts` (the `startLane` command at `:1157-1252`, and the
  `runLane` input at `:1221-1252`)
- `apps/desktop-extension/src/shell/host.ts` (`workspaceFolders()`, `:45` — already exists, use it)
- tests: `apps/desktop-extension/test/session/bridge-workspace.test.ts` (new), and the existing lane
  tests updated to the two-field input (`test/session/lane-start*.test.ts`, `lane-run*.test.ts`,
  `worktree-provisioning*.test.ts`, `agent-transport*.test.ts`, and whatever `activate` test drives the
  command).

**Do**
1. Write `resolveBridgeWorkspace` first, red-then-green, with these cases: one root equal to the folder
   → that id; the folder inside one of two roots → the **longest** matching root; no root covers the
   folder → `no_matching_workspace`; no folder open → `no_folder_open`; `listWorkspaces` throwing →
   `no_matching_workspace` (a bridge that cannot answer is not a permission to guess).
   **A test that asserts the chosen id is the one whose root matched, not merely that it is defined** —
   that is the whole point of the module.
   *Amended 2026-11-05 after Task 1's reviews:* the reason strings are snake_case, matching every other
   reason code in the tree (`approval_denied`, the bridge's `invalid_request`), because the
   incoming-changes surface already spells its causes that way and one vocabulary must bridge them;
   containment is the bridge's own rule (`apps/local-agent-bridge/src/workspace.ts:71-72`,
   `path.relative` through the platform module), not a `startsWith` prefix test, because Windows folds a
   drive letter's case and POSIX must not.
2. Replace the single `workspaceId` in the four composition modules with `apiWorkspaceId` /
   `bridgeWorkspaceId` per I-1 and I-2. `createLaneAgentPort`, `bridge.createWorktree`,
   `bridge.listWorktrees` take the bridge id; `joinLane`, `attachLaneWorktree`, `appendLaneEvent` take
   the API id.
3. In `activate.ts`, resolve before anything is created, in the existing refusal order (build →
   signed-out → bridge-connected → preview → session → **bridge workspace**), and show a fixed sentence
   when it fails. Delete the `as WorkspaceId` cast at `:1226`.
   *Amended 2026-11-05 (Ruling 12):* resolve **the folder the preview was built from**
   (`workspaceFolders()[0]`, the same value `:1008` hands the preview), not the first folder the bridge
   happens to approve. A loop over every open folder would start the lane in a different checkout than
   the one whose index fed the prompt, which is the same defect this task exists to close.
4. Add one regression test that **fails if the two fields are swapped**: a fake bridge that records the
   `workspaceId` of every call and a fake client that records every API path, asserting the bridge saw
   the bridge id and the API saw the API id. If a swap does not turn this test red, the test is vacuous.

**Do not** touch the bridge's `WorkspaceRegistry`, add a bridge command, change the approval gate, or
persist anything. No migration in this task.

### Task 2 — the bridge workspace is proven to be the repository the workspace is linked to

**Files** `apps/desktop-extension/src/session/bridge-workspace.ts` (extend), `lane-run.ts` or
`activate.ts` (whichever now owns the pre-join check — decide by reading Task 1's result, do not put
the same check in both), `apps/desktop-extension/src/session/api-client.ts` only if a read of the
linked repository is not already exposed (check first; the route exists, the client method may too).
**Tests** in `test/session/`.

**Do**
1. Before `startLane` joins, read `repositoryIdentity(bridgeWorkspaceId)` from the bridge and the
   workspace's linked repository from the API, and compare with the contract's canonical form. Refuse
   with a fixed sentence (`LANE_START_REPO_MISMATCH`-style const) when they differ, or when the
   workspace has no linked repository, or when the bridge cannot answer.
2. A refusal here must create nothing: no lane joined, no worktree, no process. Assert the join port
   was never called — the same shape as the existing detection-order test (`lane-run.ts:181-219`
   precedent).
3. **Reuse, do not re-derive**: if `packages/contracts` already exports a canonicalizer or comparator
   for repository identities, import it. A second implementation of that rule is called out in
   AGENTS.md §5.1 as how the worst drift started.

**Skip clause.** If the check turns out to need a new API route or a new persisted field, **stop and
report** rather than building one — that is a slice of its own, and this plan does not authorize new
tenant state. A `git.identity`-vs-stored-link comparison over existing reads is the whole task.

### Task 3 — one command starts the whole product for a person

**Files** `scripts/dev.mjs` (new), `package.json` (a `dev` script), `apps/api/.env.example` /
`apps/bff/.env.example` (only if a needed variable is undocumented — check first).

**Do** — start, in order, with the child handles kept and killed on SIGINT: the embedded database
(`live-db.mjs`'s own mechanism), the API with `CODEHAVEN_DEV_SEED=1` and a generated
`CODEHAVEN_DEV_SEED_PASSWORD`, then the BFF with `API_ORIGIN` pointed at it. Print, and nothing else:
the front-door URL, the sign-in address to use, and the workspace/session/lane ids the seed already
prints (`apps/api/src/main.ts:276-278`).
**Gate, and it must be a check rather than a look:** `node scripts/dev.mjs` starts, then a request to
`GET http://127.0.0.1:4300/bff/api/workspaces` **unauthenticated** answers `401`, and `GET /sign-in`
answers `200` with HTML. Add the commands to a short `--check` mode of the same script so the evidence
bundle can run it in one line. No new framework, no process manager dependency (AGENTS.md: nothing new
that a few lines of `node:child_process` covers).

### Task 4 — the seam proven over a real bridge and a real API

**Files** `tests/integration/lane-workspace-seam.test.ts` (new, or a live probe at
`apps/desktop-extension/test/lane-run-seam-live.ts` off the default glob if the database dependency
makes an integration test impossible on this machine — decide after reading how the other
bridge+api wire tests handle it, e.g. `lane-stream-gate.test.ts` and `opencode-bridge-live.ts`).

**Do** — start a real bridge (named pipe on Windows, `endpoint.ts`) over `--workspace` pointing at a
real throwaway git checkout, and a real API against the live database. Sign in, resolve the bridge
workspace through the **production** `resolveBridgeWorkspace`, run `runLane` with the deterministic fake
adapter, and assert: the join row exists under the **API** workspace id; the worktree exists on disk
under the **bridge** workspace; at least one lane event is readable back from the API for that lane.
**Assert the two ids are different values** — if they came out equal the test proves nothing, so the
test must fail if the fixture ever hands out one id for both.

**This is the task that closes the gate in §1.** It is agent-runnable, unlike E.3, and it does not
pretend to be E.3: it uses the fake adapter, so **no model call and no human approval** is observed.

### Task 5 — evidence and status

**Files** `docs/evidence/2026-11-06-i3-workspace-seam.md` (new), `nextsteps.md`, `progress.md`.
**Do** — the bundle names each command from Tasks 1-4 with its real output, re-measured counts (unit,
integration, studio, per platform and per `DATABASE_URL` state — decision 43), and an explicit
"what this does not prove" section: no real provider, no person watching, no editor build loaded.
Update `nextsteps.md` §3.1/§3.3/§4 and add `progress.md` §6.55. **Do not copy numbers from this plan or
from a prior document; measure them in this task.**

## 5. Baseline this plan was written against

Measured on this machine (Windows 11, node v24.18/24.19 class, no `DATABASE_URL`) at `c469b6e9` before
Task 1:
- `tsc --build --force` exit **0**; `biome check --formatter-enabled=false .` clean over **410 files**.
- `design/studio`: `npm run typecheck` exit **0**, `npm test` **178 — 178 pass** (21 files).
- `apps/web`: `npm install` added 41 packages; `npm run typecheck` exit **0**; `npm run build` exit **0**
  — 2801 modules, `dist/assets/index-*.js` **840.64 kB** (gzip 259.81 kB). **The prior claim that "the
  front door does not build" is false**: it had no `node_modules` on this machine, and it builds once
  installed. The chunk-size warning is real and unaddressed; it is not in this plan's scope.
- The unit suite at this head is documented in `nextsteps.md` §1 as 2221 — 2098 pass / 1 fail / 122 skip
  without `DATABASE_URL`. **Task 1 re-measures it; do not quote that row as this plan's result.**

## 6. The gate

```
node node_modules/typescript/bin/tsc --build --force
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node --test "apps/desktop-extension/test/**/*.test.ts"
node --test "tests/integration/**/*.test.ts"
node scripts/dev.mjs --check
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
```

Closed when every one exits 0 with the documented Windows residue explained and unchanged, **and**
Task 4's assertion "the two ids differ and each reached its own side" is on the record. Not closed by a
lane starting in a fake host, which is the state this plan starts from.

## 7. Explicitly out of scope

- E.3 — a person watching a run. Manual, and it stays open after this plan.
- The two mock studio pages (`IncomingChanges.tsx`, `Dashboard`'s mock regions) and the rest of the
  front-door wiring — the next plan (I5), sized by the surface audit.
- Anything that persists coordination state (claims, reservations, leases) or adds a tenant table —
  that is I6, informed by the Amoeba multiplayer reference in `docs/references/amoeba-multiplayer/`.
- CP5.6's live Codex/Claude probes (they spend tokens and need signed-in CLIs), the email provider
  decision, `localOnly`, CI-as-required-check.
- Splitting the 840 kB web bundle.
