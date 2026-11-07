### Task 4: The pure model

One function, no I/O. It turns the server's rows and this machine's diff answers into rows a surface
can paint, and it is the only place that decides *why* apply is not offered.

**Files:**
- Create: `apps/desktop-extension/src/session/incoming-changes.ts`
- Test: `apps/desktop-extension/test/incoming-changes.test.ts`

**Interfaces:**
- Consumes: `SnapshotMetadata` (Task 1).
- Produces, for Task 5 and for the UI lane:
  ```ts
  export type IncomingChangeVerb = "review" | "apply";
  export interface IncomingChangeCommands { readonly review: string; readonly apply: string }
  export type IncomingChangeDiff =
    | { readonly kind: "computed"; readonly fileCount: number; readonly insertions: number;
        readonly deletions: number; readonly changedPaths: readonly string[] }
    | { readonly kind: "absent"; readonly why: "commit_not_local" | "bridge_unavailable" | "git_failed" };
  export interface IncomingChangeRow {
    readonly id: string; readonly label: string; readonly description: string;
    readonly tooltip: string; readonly iconId: string; readonly warning: boolean;
    readonly verbs: readonly IncomingChangeVerb[]; readonly blocked?: string;
  }
  export interface IncomingChangesPresentation {
    readonly title: string; readonly subtitle: string;
    readonly rows: readonly IncomingChangeRow[];
    readonly empty: string; readonly nextAction: string;
    readonly commands: IncomingChangeCommands;
  }
  export interface IncomingLane { readonly laneId: string; readonly label: string; readonly actorId: string }
  export interface IncomingSnapshot { readonly snapshot: SnapshotMetadata; readonly diff?: IncomingChangeDiff }
  export interface IncomingChangesInput {
    readonly laneId: string; readonly viewerId: string;
    readonly lanes: readonly IncomingLane[]; readonly snapshots: readonly IncomingSnapshot[];
    readonly commands: IncomingChangeCommands;
  }
  export const deriveIncomingChanges: (input: IncomingChangesInput) => IncomingChangesPresentation;
  ```

- [ ] **Step 1: Write the failing test**

Create `apps/desktop-extension/test/incoming-changes.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import type { SnapshotMetadata } from "@codehaven/contracts";
import {
  deriveIncomingChanges,
  type IncomingChangeCommands,
  type IncomingLane,
} from "../src/session/incoming-changes.ts";

const MY_LANE = "11111111-1111-4111-8111-111111111111";
const OTHER_LANE = "22222222-2222-4222-8222-222222222222";
const VIEWER = "33333333-3333-4333-8333-333333333333";
const AUTHOR = "44444444-4444-4444-8444-444444444444";
const COMMANDS: IncomingChangeCommands = {
  review: "codehaven.reviewSnapshot",
  apply: "codehaven.applySnapshot",
};
const LANES: readonly IncomingLane[] = [
  { laneId: MY_LANE, label: "mine", actorId: VIEWER },
  { laneId: OTHER_LANE, label: "theirs", actorId: AUTHOR },
];

const snapshot = (over: Partial<SnapshotMetadata> = {}): SnapshotMetadata =>
  ({
    snapshotId: "55555555-5555-4555-8555-555555555555",
    workspaceId: "66666666-6666-4666-8666-666666666666",
    sessionId: "77777777-7777-4777-8777-777777777777",
    laneId: OTHER_LANE,
    baseCommit: "a".repeat(40),
    commit: "b".repeat(40),
    tree: "c".repeat(40),
    ref: "refs/cosession/x/y/z",
    authorId: AUTHOR,
    deviceId: "88888888-8888-4888-8888-888888888888",
    idempotencyKey: "idem-1",
    createdAt: "2026-10-31T10:00:00.000Z",
    state: "published",
    reviewedBy: null,
    appliedLaneId: null,
    appliedResult: null,
    ...over,
  }) as SnapshotMetadata;

const derive = (snapshots: readonly { snapshot: SnapshotMetadata; diff?: never }[]) =>
  deriveIncomingChanges({
    laneId: MY_LANE,
    viewerId: VIEWER,
    lanes: LANES,
    snapshots,
    commands: COMMANDS,
  });

test("a snapshot from the person's own lane is not incoming", () => {
  const presentation = derive([{ snapshot: snapshot({ laneId: MY_LANE, authorId: VIEWER }) }]);
  assert.deepEqual(presentation.rows, []);
  // The invariant the surface branches on: a row set and the sentence that
  // explains its absence can never both be present.
  assert.equal(presentation.empty !== "", true);
});

test("a published snapshot offers review, and names the lane it came from", () => {
  const [row] = derive([{ snapshot: snapshot() }]).rows;
  assert.equal(row?.id, "55555555-5555-4555-8555-555555555555");
  assert.deepEqual(row?.verbs, ["review"]);
  assert.equal(row?.label.startsWith("theirs"), true);
  assert.equal(row?.blocked, undefined);
});

test("a snapshot the person wrote is not offered for self-review", () => {
  // The server refuses this with `forbidden`; the row says so before the click
  // rather than after it.
  const [row] = derive([{ snapshot: snapshot({ authorId: VIEWER }) }]).rows;
  assert.deepEqual(row?.verbs, []);
  assert.equal(row?.blocked, "Only another member can review your snapshot.");
});

test("apply is offered only when this machine could compute the diff", () => {
  const [ready] = derive([
    {
      snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }),
      diff: { kind: "computed", fileCount: 2, insertions: 5, deletions: 1, changedPaths: ["a", "b"] },
    },
  ]).rows;
  assert.deepEqual(ready?.verbs, ["apply"]);
  assert.equal(ready?.blocked, undefined);
  assert.equal(ready?.description, "Ready to apply");
});

test("a commit this machine does not have is why apply is not offered", () => {
  // The gate's sentence. A row that offered apply here would be offering a
  // merge of a commit that is not on this disk.
  const [row] = derive([
    {
      snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }),
      diff: { kind: "absent", why: "commit_not_local" },
    },
  ]).rows;
  assert.deepEqual(row?.verbs, []);
  assert.equal(
    row?.blocked,
    "Apply is unavailable: this snapshot's commit is not on this machine.",
  );
  assert.equal(row?.description, "Reviewed — cannot apply here");
});

test("an unasked diff is not a claim that there are no changes", () => {
  const [row] = derive([{ snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }) }]).rows;
  assert.deepEqual(row?.verbs, []);
  assert.equal(row?.blocked, "Apply is unavailable: this machine could not read the snapshot's changes.");
});

test("applied-to-my-lane and applied-elsewhere are different rows", () => {
  const mine = derive([
    { snapshot: snapshot({ state: "applied", appliedLaneId: MY_LANE, appliedResult: "ok" }) },
  ]).rows[0];
  const theirs = derive([
    { snapshot: snapshot({ state: "applied", appliedLaneId: OTHER_LANE, appliedResult: "ok" }) },
  ]).rows[0];
  assert.equal(mine?.description, "Applied to your lane");
  assert.equal(theirs?.description, "Applied to another lane");
  assert.notEqual(mine?.tooltip, theirs?.tooltip);
});

test("a conflict in the person's lane warns and says what to do", () => {
  const [row] = derive([
    { snapshot: snapshot({ state: "conflicted", appliedLaneId: MY_LANE, appliedResult: "conflicted" }) },
  ]).rows;
  assert.equal(row?.warning, true);
  assert.equal(row?.iconId, "warning");
  assert.equal(row?.blocked, "Resolve the conflicted files in your lane; this record stays conflicted.");
});

test("the newest snapshot is first, and the empty sentence is exactly one sentence", () => {
  const rows = derive([
    { snapshot: snapshot({ createdAt: "2026-10-31T09:00:00.000Z" }) },
    { snapshot: snapshot({ snapshotId: "99999999-9999-4999-8999-999999999999", createdAt: "2026-10-31T11:00:00.000Z" }) },
  ]).rows;
  assert.equal(rows[0]?.id, "99999999-9999-4999-8999-999999999999");
  const empty = derive([]);
  assert.equal(empty.empty, "No other lane has published a snapshot in this session.");
  assert.equal(empty.nextAction, "Publish a snapshot from another lane to see it here.");
  assert.deepEqual(empty.commands, COMMANDS);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test apps/desktop-extension/test/incoming-changes.test.ts`
Expected: FAIL — the module does not exist.

- [ ] **Step 3: Write the model**

Create `apps/desktop-extension/src/session/incoming-changes.ts`. The rules, in one table — every
branch below is one row of it:

| `state` | condition | verbs | `blocked` |
|---|---|---|---|
| `published` | `authorId === viewerId` | — | "Only another member can review your snapshot." |
| `published` | otherwise | `review` | — |
| `reviewed` | diff computed | `apply` | — |
| `reviewed` | diff absent / `commit_not_local` | — | "Apply is unavailable: this snapshot's commit is not on this machine." |
| `reviewed` | diff absent / `bridge_unavailable` | — | "Apply needs the local bridge, which is not running." |
| `reviewed` | diff absent / `git_failed` | — | "Apply is unavailable: the local repository could not be read." |
| `reviewed` | no diff at all | — | "Apply is unavailable: this machine could not read the snapshot's changes." |
| `applied` | `appliedLaneId === laneId` | — | — ("Applied to your lane") |
| `applied` | otherwise | — | — ("Applied to another lane") |
| `conflicted` | `appliedLaneId === laneId` | — | "Resolve the conflicted files in your lane; this record stays conflicted." |
| `conflicted` | otherwise | — | — ("Conflicts in another lane") |
| `merged` | any | — | — (unreachable: no transition writes it) |

Implementation notes that are part of the contract:

- Rows are filtered to `snapshot.laneId !== input.laneId`, sorted newest first by `Date.parse` of
  `createdAt`, tie-broken by `snapshotId` **descending** — the same order the adapter's `list`
  returns, so two lanes' pages interleave the way one lane's page is ordered.
- The lane label comes from `input.lanes`; an unknown lane id falls back to the first 8 characters
  of the id, never to an empty string.
- `warning` is true only for a conflict in the person's own lane — a state they have to act on.
  Every other state is information.
- `icons`: `git-pull-request` for `published`/`reviewed`, `check` for `applied`, `warning` for
  `conflicted`.
- `label` is short enough for a 200 px panel: `` `${laneLabel} · ${fileCount} files` `` when the diff
  is computed (singular "1 file"), `` `${laneLabel} · ${shortId(snapshot.snapshotId)}` `` when it is
  not. The full detail lives in `tooltip`.
- `tooltip` is the row's whole story in one sentence per fact: the state phrase, what changed, the
  reviewer, and — when present — `blocked`.
- `empty` is `"No other lane has published a snapshot in this session."` when there are no rows and
  `""` otherwise. **Test the invariant**: `(rows.length === 0) === (empty !== "")`.
- `nextAction`, in this order: no rows → "Publish a snapshot from another lane to see it here.";
  any row offers `review` → "Review a published snapshot to make it applicable."; any row offers
  `apply` → "Apply a reviewed snapshot to bring its changes into your lane."; any row is a conflict
  in the person's lane → "Resolve the conflicted files in your lane."; otherwise → "Nothing to do:
  every incoming snapshot has already been applied."
- `subtitle`: `"Nothing incoming"` when empty, else `` `${rows.length} from ${laneCount} lanes` ``
  (singular "1 lane").
- `title`: `"Incoming changes"`.
- No `Date`, no `now()`, no I/O: the model is a function of its input, so its tests are exhaustive.

- [ ] **Step 4: Run the test until green**

Run: `node --test apps/desktop-extension/test/incoming-changes.test.ts`
Expected: PASS. Then run the app suite once to be sure nothing else imported a name that changed.

- [ ] **Step 5: Format and commit**

```bash
node node_modules/@biomejs/biome/bin/biome format --write apps/desktop-extension/src/session/incoming-changes.ts apps/desktop-extension/test/incoming-changes.test.ts
git add apps/desktop-extension/src/session/incoming-changes.ts apps/desktop-extension/test/incoming-changes.test.ts
git commit -m "feat(extension): the incoming-changes model, and the sentence that says why apply is not offered"
```

---

