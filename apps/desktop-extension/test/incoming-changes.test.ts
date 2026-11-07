import assert from "node:assert/strict";
import test from "node:test";
import type { LaneId, SnapshotId, SnapshotMetadata, UserId } from "@codehaven/contracts";
import {
  deriveIncomingChanges,
  type IncomingChangeCommands,
  type IncomingLane,
  type IncomingLaneState,
  type IncomingSnapshot,
  signedOutIncomingChanges,
} from "../src/session/incoming-changes.ts";

// Branded, because the contract's ids are: a fixture that carries a plain
// string is a fixture the server could never have sent.
const MY_LANE = "11111111-1111-4111-8111-111111111111" as LaneId;
const OTHER_LANE = "22222222-2222-4222-8222-222222222222" as LaneId;
const VIEWER = "33333333-3333-4333-8333-333333333333" as UserId;
const AUTHOR = "44444444-4444-4444-8444-444444444444" as UserId;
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

const derive = (snapshots: readonly IncomingSnapshot[], laneState?: IncomingLaneState) =>
  deriveIncomingChanges({
    laneId: MY_LANE,
    viewerId: VIEWER,
    lanes: LANES,
    snapshots,
    ...(laneState === undefined ? {} : { laneState }),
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
  assert.equal(row?.laneId, OTHER_LANE);
  assert.equal(row?.baseCommit, "a".repeat(40));
  assert.equal(row?.commit, "b".repeat(40));
  assert.deepEqual(row?.verbs, ["review"]);
  assert.equal(row?.label.startsWith("theirs"), true);
  assert.equal(row?.blocked, undefined);
  // Nobody previewed this row, so it carries no sentence about a merge.
  assert.equal(row?.preview, undefined);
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
      diff: {
        kind: "computed",
        fileCount: 2,
        insertions: 5,
        deletions: 1,
        changedPaths: ["a", "b"],
      },
    },
  ]).rows;
  assert.deepEqual(ready?.verbs, ["apply"]);
  assert.equal(ready?.blocked, undefined);
  assert.equal(ready?.description, "Ready to apply");
});

test("a tooltip names five paths and counts the rest", () => {
  // A tooltip is a story, not a wall: the names that fit, and the number that
  // did not, so a 12-file change cannot read as a 5-file one.
  const paths = Array.from({ length: 12 }, (_, index) => `src/file-${index + 1}.ts`);
  const [row] = derive([
    {
      snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }),
      diff: {
        kind: "computed",
        fileCount: paths.length,
        insertions: 12,
        deletions: 0,
        changedPaths: paths,
      },
    },
  ]).rows;
  assert.equal(row?.tooltip.includes("and 7 more"), true);
  assert.equal(row?.tooltip.includes("src/file-5.ts"), true);
  assert.equal(row?.tooltip.includes("src/file-6.ts"), false);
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
  assert.equal(
    row?.blocked,
    "Apply is unavailable: this machine could not read the snapshot's changes.",
  );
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
    {
      snapshot: snapshot({
        state: "conflicted",
        appliedLaneId: MY_LANE,
        appliedResult: "conflicted",
      }),
    },
  ]).rows;
  assert.equal(row?.warning, true);
  assert.equal(row?.iconId, "warning");
  assert.equal(
    row?.blocked,
    "Resolve the conflicted files in your lane; this record stays conflicted.",
  );
});

test("the newest snapshot is first, and the empty sentence is exactly one sentence", () => {
  const rows = derive([
    { snapshot: snapshot({ createdAt: "2026-10-31T09:00:00.000Z" }) },
    {
      snapshot: snapshot({
        snapshotId: "99999999-9999-4999-8999-999999999999" as SnapshotId,
        createdAt: "2026-10-31T11:00:00.000Z",
      }),
    },
  ]).rows;
  assert.equal(rows[0]?.id, "99999999-9999-4999-8999-999999999999");
  const empty = derive([]);
  assert.equal(empty.empty, "No other lane has published a snapshot in this session.");
  assert.equal(empty.nextAction, "Publish a snapshot from another lane to see it here.");
  assert.deepEqual(empty.commands, COMMANDS);
});

test("the bridge's two refusals are two different sentences", () => {
  // "Not running" and "would not answer" send a person to different places, so
  // they may not share a sentence.
  const bridge = derive([
    {
      snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }),
      diff: { kind: "absent", why: "bridge_unavailable" },
    },
  ]).rows[0];
  assert.equal(bridge?.blocked, "Apply needs the local bridge, which is not running.");

  const repository = derive([
    {
      snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }),
      diff: { kind: "absent", why: "git_failed" },
    },
  ]).rows[0];
  assert.equal(
    repository?.blocked,
    "Apply is unavailable: the local repository could not be read.",
  );
});

test("a running bridge with nothing approved here is not called a bridge that is down", () => {
  // Two configuration facts, two fixes, and neither may borrow the sentence
  // about a machine that is not running: that one tells a person to start a
  // bridge that is already up. Neither sentence names a root or an id.
  const noRoot = derive([
    {
      snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }),
      diff: { kind: "absent", why: "no_matching_workspace" },
    },
  ]).rows[0];
  assert.equal(
    noRoot?.blocked,
    "Apply is unavailable: the local bridge has no approved workspace for this folder. Start the bridge against this folder, then try again.",
  );
  assert.deepEqual(noRoot?.verbs, []);

  const noFolder = derive([
    {
      snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }),
      diff: { kind: "absent", why: "no_folder_open" },
    },
  ]).rows[0];
  assert.equal(
    noFolder?.blocked,
    "Apply is unavailable: no workspace folder is open in the editor.",
  );
  assert.deepEqual(noFolder?.verbs, []);
});

test("a conflict in another lane is information, not a warning", () => {
  const [row] = derive([
    {
      snapshot: snapshot({
        state: "conflicted",
        appliedLaneId: OTHER_LANE,
        appliedResult: "conflicted",
      }),
    },
  ]).rows;
  assert.equal(row?.description, "Conflicts in another lane");
  assert.equal(row?.warning, false);
  assert.equal(row?.blocked, undefined);
});

const APPLIED_HERE: IncomingSnapshot = {
  snapshot: snapshot({ state: "applied", appliedLaneId: MY_LANE, appliedResult: "ok" }),
};

test("an apply says it is uncommitted only when the worktree confirms it", () => {
  // `apply` runs `merge --no-commit`, so a clean apply leaves the merge staged:
  // "Applied to your lane" then describes work that is not in the history yet.
  const uncommitted = derive([APPLIED_HERE], { conflictedPaths: [], mergePending: true }).rows[0];
  assert.equal(uncommitted?.description, "Merged into your lane; commit to finish");

  // The person committed, so the old wording is now the true one.
  const committed = derive([APPLIED_HERE], { conflictedPaths: [], mergePending: false }).rows[0];
  assert.equal(committed?.description, "Applied to your lane");
});

test("an unanswerable lane keeps the old wording rather than guessing", () => {
  // No bridge, so nobody can say whether the merge was committed. The row may
  // claim only what the server recorded; a sentence that guessed would be worse
  // than the one it replaced.
  const [row] = derive([APPLIED_HERE]).rows;
  assert.equal(row?.description, "Applied to your lane");
  assert.equal(row?.tooltip.includes("commit to finish"), false);
});

test("a conflict in the person's lane names the files still unmerged", () => {
  const conflicted: IncomingSnapshot = {
    snapshot: snapshot({
      state: "conflicted",
      appliedLaneId: MY_LANE,
      appliedResult: "conflicted",
    }),
  };
  const [row] = derive([conflicted], {
    conflictedPaths: ["src/a.ts", "src/b.ts"],
    mergePending: true,
  }).rows;
  assert.equal(row?.tooltip.includes("2 unmerged files"), true);
  assert.equal(row?.tooltip.includes("src/a.ts, src/b.ts"), true);
  // The stored record still says conflicted, so the advice does not change.
  assert.equal(
    row?.blocked,
    "Resolve the conflicted files in your lane; this record stays conflicted.",
  );
});

test("a conflict whose files are all resolved says the commit is what is left", () => {
  const conflicted: IncomingSnapshot = {
    snapshot: snapshot({
      state: "conflicted",
      appliedLaneId: MY_LANE,
      appliedResult: "conflicted",
    }),
  };
  const staged = derive([conflicted], { conflictedPaths: [], mergePending: true }).rows[0];
  assert.equal(staged?.tooltip.includes("Every conflicted file is resolved"), true);

  // No merge on disk at all: the record is stale, and the row says so instead
  // of leaving a person looking for files that are not unmerged.
  const none = derive([conflicted], { conflictedPaths: [], mergePending: false }).rows[0];
  assert.equal(none?.tooltip.includes("no merge in progress and no unmerged files"), true);
});

test("a conflict in another lane is never described by this lane's worktree", () => {
  // The lane state is a fact about the person's own worktree; attaching it to
  // somebody else's row would attribute their files to it.
  const [row] = derive(
    [
      {
        snapshot: snapshot({
          state: "conflicted",
          appliedLaneId: OTHER_LANE,
          appliedResult: "conflicted",
        }),
      },
    ],
    { conflictedPaths: ["src/a.ts"], mergePending: true },
  ).rows;
  assert.equal(row?.tooltip.includes("unmerged"), false);
  assert.equal(row?.description, "Conflicts in another lane");
});

test("a merged row is information: no verbs, and nothing to say about it", () => {
  // No transition writes `merged`. It is rendered as what it is — a state with
  // nothing to do — rather than given verbs it cannot honour.
  const [row] = derive([{ snapshot: snapshot({ state: "merged" }) }]).rows;
  assert.deepEqual(row?.verbs, []);
  assert.equal(row?.blocked, undefined);
  assert.equal(row?.warning, false);
});

test("the next action is the first one that applies, in the plan's order", () => {
  const published: IncomingSnapshot = { snapshot: snapshot() };
  const ready: IncomingSnapshot = {
    snapshot: snapshot({
      snapshotId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as SnapshotId,
      state: "reviewed",
      reviewedBy: AUTHOR,
    }),
    diff: { kind: "computed", fileCount: 1, insertions: 1, deletions: 0, changedPaths: ["a"] },
  };
  const conflictedHere: IncomingSnapshot = {
    snapshot: snapshot({
      snapshotId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as SnapshotId,
      state: "conflicted",
      appliedLaneId: MY_LANE,
      appliedResult: "conflicted",
    }),
  };
  const appliedHere: IncomingSnapshot = {
    snapshot: snapshot({
      snapshotId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as SnapshotId,
      state: "applied",
      appliedLaneId: MY_LANE,
      appliedResult: "ok",
    }),
  };

  // Review outranks apply, apply outranks the conflict: the first thing a
  // person can do is the thing to say.
  assert.equal(
    derive([published, ready, conflictedHere]).nextAction,
    "Review a published snapshot to make it applicable.",
  );
  assert.equal(
    derive([ready, conflictedHere]).nextAction,
    "Apply a reviewed snapshot to bring its changes into your lane.",
  );
  assert.equal(derive([conflictedHere]).nextAction, "Resolve the conflicted files in your lane.");
  assert.equal(
    derive([appliedHere]).nextAction,
    "Nothing to do: every incoming snapshot has already been applied.",
  );
});

test("the row set and the empty sentence are never both present", () => {
  const cases = [
    derive([]),
    derive([{ snapshot: snapshot({ laneId: MY_LANE, authorId: VIEWER }) }]),
    derive([{ snapshot: snapshot() }]),
    derive([
      { snapshot: snapshot({ state: "applied", appliedLaneId: OTHER_LANE, appliedResult: "ok" }) },
    ]),
  ];
  for (const presentation of cases) {
    assert.equal(presentation.rows.length === 0, presentation.empty !== "");
  }
  assert.equal(cases[0]?.subtitle, "Nothing incoming");
  assert.equal(cases[2]?.subtitle, "1 from 1 lane");
});

test("an unknown lane is named by its id, never by nothing", () => {
  const presentation = deriveIncomingChanges({
    laneId: MY_LANE,
    viewerId: VIEWER,
    lanes: LANES,
    snapshots: [
      { snapshot: snapshot({ laneId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" as LaneId }) },
    ],
    commands: COMMANDS,
  });
  assert.equal(presentation.rows[0]?.label.startsWith("dddddddd · "), true);
});

test("a reviewed snapshot with conflicts says how many before anyone applies", () => {
  const [row] = derive([
    {
      snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }),
      diff: {
        kind: "computed",
        fileCount: 2,
        insertions: 2,
        deletions: 0,
        changedPaths: ["a.ts", "b.ts"],
      },
      preview: {
        kind: "preview",
        conflictedPaths: ["a.ts", "b.ts"],
        targetDirty: false,
        resultCode: "conflicted",
      },
    },
  ]).rows;
  assert.equal(row?.preview, "2 files would conflict: a.ts, b.ts");
  // A previewed conflict is not a refusal: applying is how the person resolves it.
  assert.deepEqual(row?.verbs, ["apply"]);
});

test("a clean preview says there is nothing to resolve", () => {
  const [row] = derive([
    {
      snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }),
      diff: {
        kind: "computed",
        fileCount: 1,
        insertions: 1,
        deletions: 0,
        changedPaths: ["a.ts"],
      },
      preview: {
        kind: "preview",
        conflictedPaths: [],
        targetDirty: false,
        resultCode: "clean",
      },
    },
  ]).rows;
  assert.equal(row?.preview, "No conflicts");
});

test("a preview on a dirty lane says what it ignores", () => {
  const [row] = derive([
    {
      snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }),
      diff: {
        kind: "computed",
        fileCount: 1,
        insertions: 1,
        deletions: 0,
        changedPaths: ["a.ts"],
      },
      preview: {
        kind: "preview",
        conflictedPaths: [],
        targetDirty: true,
        resultCode: "clean",
      },
    },
  ]).rows;
  // A preview computed against HEAD while the lane holds uncommitted work
  // describes a merge that will not happen; the sentence has to say so.
  assert.equal(row?.preview, "No conflicts; your uncommitted changes are not included");
});

test("a long conflict list is bounded the way a tooltip is", () => {
  const paths = Array.from({ length: 12 }, (_, index) => `src/file-${index + 1}.ts`);
  const [row] = derive([
    {
      snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }),
      diff: {
        kind: "computed",
        fileCount: paths.length,
        insertions: 12,
        deletions: 0,
        changedPaths: paths,
      },
      preview: {
        kind: "preview",
        conflictedPaths: paths,
        targetDirty: false,
        resultCode: "conflicted",
      },
    },
  ]).rows;
  assert.equal(row?.preview, `12 files would conflict: ${paths.slice(0, 5).join(", ")} and 7 more`);
});

test("a stale base is said in words and apply is withheld, not disabled", () => {
  const [row] = derive([
    {
      snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }),
      diff: {
        kind: "computed",
        fileCount: 1,
        insertions: 1,
        deletions: 0,
        changedPaths: ["a.ts"],
      },
      preview: {
        kind: "preview",
        conflictedPaths: [],
        targetDirty: false,
        resultCode: "stale_base",
      },
    },
  ]).rows;
  const sentence = "This snapshot's base is not in your lane; applying it would be refused";
  assert.equal(row?.preview, sentence);
  assert.equal(row?.blocked, sentence);
  // Absent from `verbs`, not present with a disabled flag: there is no such flag.
  assert.deepEqual(row?.verbs, []);
  assert.equal(row?.description, "Reviewed — cannot apply here");
});

test("the signed-out presentation says nothing was read, in the shape the painter knows", () => {
  const presentation = signedOutIncomingChanges(COMMANDS);
  assert.equal(presentation.title, "Incoming changes");
  assert.deepEqual([...presentation.rows], []);
  // `empty` is set exactly when there are no rows — the invariant every derived
  // surface holds — and it says the read did not happen rather than claiming
  // no lane published, the one sentence a signed-out editor cannot make.
  assert.notEqual(presentation.empty, "");
  assert.match(presentation.empty, /signed out/);
  assert.doesNotMatch(presentation.empty, /no other lane has published/);
  assert.match(presentation.nextAction, /sign in/i);
  // The commands ride along because the shape carries them; with no rows, no
  // verb points at them.
  assert.deepEqual(presentation.commands, COMMANDS);
});
