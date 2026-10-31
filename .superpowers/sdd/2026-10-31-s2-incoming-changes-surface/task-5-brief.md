### Task 5: The read that feeds the model

One function that does the fan-out: one `GET` per other lane, one `git.diff` per snapshot that could
still be acted on, one presentation. Clients are injected so the test needs no server and the live
test in Task 6 needs no fake.

**Files:**
- Create: `apps/desktop-extension/src/session/incoming-changes-read.ts`
- Test: `apps/desktop-extension/test/incoming-changes-read.test.ts`

**Interfaces:**
- Consumes: `readSnapshots` (Task 3), `deriveIncomingChanges` and its types (Task 4), `gitDiff`
  (`apps/desktop-extension/src/bridge-client/client.ts:453`), `BridgeError`
  (`apps/desktop-extension/src/bridge-client/errors.ts:10`).
- Produces:
  ```ts
  export interface ReadIncomingChangesInput {
    readonly client: Pick<ApiClient, "readSnapshots">;
    /** Absent when no bridge is running: every diff is then `bridge_unavailable`. */
    readonly bridge: Pick<BridgeClient, "gitDiff"> | undefined;
    readonly accessToken: string;
    readonly workspaceId: string;
    readonly sessionId: string;
    readonly laneId: string;
    readonly viewerId: string;
    readonly lanes: readonly IncomingLane[];
    readonly commands: IncomingChangeCommands;
  }
  export const readIncomingChanges: (
    input: ReadIncomingChangesInput,
  ) => Promise<ApiResult<IncomingChangesPresentation>>;
  ```

- [ ] **Step 1: Write the failing test**

`apps/desktop-extension/test/incoming-changes-read.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { BridgeError } from "../src/bridge-client/errors.ts";
import { readIncomingChanges } from "../src/session/incoming-changes-read.ts";

// Fixtures: MY_LANE, OTHER_LANE, VIEWER, AUTHOR, COMMANDS, LANES, snapshot() —
// copy them from incoming-changes.test.ts so both suites describe one world.

test("every other lane is read, and the person's own lane is not", async () => {
  const asked: string[] = [];
  const result = await readIncomingChanges({
    client: {
      readSnapshots: async (_token, _workspace, _session, laneId) => {
        asked.push(laneId);
        return { ok: true, value: [] };
      },
    },
    bridge: undefined,
    accessToken: "token",
    workspaceId: "w",
    sessionId: "s",
    laneId: MY_LANE,
    viewerId: VIEWER,
    lanes: LANES,
    commands: COMMANDS,
  });
  assert.deepEqual(asked, [OTHER_LANE]);
  assert.equal(result.ok, true);
});

test("a reviewed snapshot is diffed by commit, and a missing commit blocks apply", async () => {
  const diffs: { baseCommit: string; headCommit?: string }[] = [];
  const result = await readIncomingChanges({
    client: {
      readSnapshots: async () => ({
        ok: true,
        value: [snapshot({ state: "reviewed", reviewedBy: AUTHOR })],
      }),
    },
    bridge: {
      gitDiff: async (input) => {
        diffs.push({ baseCommit: input.baseCommit, headCommit: input.headCommit });
        throw new BridgeError("not_found", "the requested Git object was not found", undefined, {
          gitCode: "git_missing",
        });
      },
    },
    accessToken: "token",
    workspaceId: "w",
    sessionId: "s",
    laneId: MY_LANE,
    viewerId: VIEWER,
    lanes: LANES,
    commands: COMMANDS,
  });
  assert.equal(result.ok, true);
  // A published snapshot has no worktree here, so the only honest diff is
  // commit-to-commit: both commits named, no path.
  assert.deepEqual(diffs, [{ baseCommit: "a".repeat(40), headCommit: "b".repeat(40) }]);
  const row = result.ok ? result.value.rows[0] : undefined;
  assert.deepEqual(row?.verbs, []);
  assert.equal(row?.blocked, "Apply is unavailable: this snapshot's commit is not on this machine.");
});

test("no bridge is said, not guessed", async () => {
  const result = await readIncomingChanges({
    client: {
      readSnapshots: async () => ({
        ok: true,
        value: [snapshot({ state: "reviewed", reviewedBy: AUTHOR })],
      }),
    },
    bridge: undefined,
    accessToken: "token",
    workspaceId: "w",
    sessionId: "s",
    laneId: MY_LANE,
    viewerId: VIEWER,
    lanes: LANES,
    commands: COMMANDS,
  });
  const row = result.ok ? result.value.rows[0] : undefined;
  assert.equal(row?.blocked, "Apply needs the local bridge, which is not running.");
});

test("an applied snapshot is not diffed: the work already landed", async () => {
  let asked = 0;
  const result = await readIncomingChanges({
    client: {
      readSnapshots: async () => ({
        ok: true,
        value: [snapshot({ state: "applied", appliedLaneId: MY_LANE, appliedResult: "ok" })],
      }),
    },
    bridge: { gitDiff: async () => { asked += 1; throw new BridgeError("internal", "x"); } },
    accessToken: "token",
    workspaceId: "w",
    sessionId: "s",
    laneId: MY_LANE,
    viewerId: VIEWER,
    lanes: LANES,
    commands: COMMANDS,
  });
  assert.equal(asked, 0);
  assert.equal(result.ok, true);
});

test("a lane that cannot be read fails the read instead of painting a partial truth", async () => {
  const result = await readIncomingChanges({
    client: {
      readSnapshots: async () => ({
        ok: false,
        failure: { kind: "unavailable", message: "the control plane did not answer" },
      }),
    },
    bridge: undefined,
    accessToken: "token",
    workspaceId: "w",
    sessionId: "s",
    laneId: MY_LANE,
    viewerId: VIEWER,
    lanes: LANES,
    commands: COMMANDS,
  });
  assert.equal(result.ok, false);
});
```

Match `ApiResult`'s failure shape from `api-client.ts` — copy an existing test's failure literal
rather than guessing `kind`.

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test apps/desktop-extension/test/incoming-changes-read.test.ts`
Expected: FAIL — the module does not exist.

- [ ] **Step 3: Write the read**

```ts
/**
 * One page per lane.
 *
 * The route's default is 50 and its own clamp is `SNAPSHOT_PAGE_LIMIT`; this is
 * a *request*, not a second clamp, and it is small because every row that could
 * still be acted on costs one `git.diff` round trip. ponytail: one page of 10
 * per lane; a session with many lanes and deep histories needs a session-level
 * read, which is a route, not a loop.
 */
const PAGE = 10;
```

The body, in order:

1. `const others = input.lanes.filter((lane) => lane.laneId !== input.laneId)`.
2. `const pages = await Promise.all(others.map((lane) => input.client.readSnapshots(input.accessToken, input.workspaceId, input.sessionId, lane.laneId)))`.
3. **The first failure is the answer** — the same rule `control-plane.ts` uses: a partial read is not
   the truth, and a surface that painted three lanes out of four would read as "nothing from the
   fourth".
4. Flatten into `IncomingSnapshot[]`, calling `diffOf` for `state === "published" || state === "reviewed"`
   only.
5. `deriveIncomingChanges({...})`.

```ts
  const diffOf = async (snapshot: SnapshotMetadata): Promise<IncomingChangeDiff> => {
    if (input.bridge === undefined) {
      return { kind: "absent", why: "bridge_unavailable" };
    }
    try {
      const diff = await input.bridge.gitDiff({
        workspaceId: input.workspaceId,
        sessionId: input.sessionId,
        laneId: snapshot.laneId,
        baseCommit: snapshot.baseCommit,
        // The commit, not the worktree: a snapshot may have outlived the
        // worktree it was taken from, which is exactly the case this surface is
        // for.
        headCommit: snapshot.commit,
      });
      return {
        kind: "computed",
        fileCount: diff.fileCount,
        insertions: diff.insertions,
        deletions: diff.deletions,
        changedPaths: diff.changedPaths,
      };
    } catch (error) {
      if (!(error instanceof BridgeError)) {
        throw error;
      }
      // `git_missing` is the bridge's own word for "that object is not in this
      // repository" — the fact the row turns into "not on this machine". Any
      // other bridge refusal is a repository this machine could not read, which
      // is a different sentence and must not be reported as the first.
      const gitCode = error.details?.gitCode;
      return { kind: "absent", why: gitCode === "git_missing" ? "commit_not_local" : "git_failed" };
    }
  };
```

- [ ] **Step 4: Run until green**

Run: `node --test apps/desktop-extension/test/incoming-changes-read.test.ts`

- [ ] **Step 5: Format and commit**

```bash
node node_modules/@biomejs/biome/bin/biome format --write apps/desktop-extension/src/session/incoming-changes-read.ts apps/desktop-extension/test/incoming-changes-read.test.ts
git add apps/desktop-extension/src/session/incoming-changes-read.ts apps/desktop-extension/test/incoming-changes-read.test.ts
git commit -m "feat(extension): the incoming-changes read, with the bridge's own words for why a diff is absent"
```

---

