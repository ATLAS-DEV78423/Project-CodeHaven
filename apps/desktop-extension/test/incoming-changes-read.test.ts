import assert from "node:assert/strict";
import test from "node:test";
import type { LaneId, SnapshotMetadata, UserId } from "@codehaven/contracts";
import { BridgeError } from "../src/bridge-client/errors.ts";
import type { IncomingChangeCommands, IncomingLane } from "../src/session/incoming-changes.ts";
import { readIncomingChanges } from "../src/session/incoming-changes-read.ts";

/**
 * The read, with both clients faked.
 *
 * The fixtures are copied from `incoming-changes.test.ts` rather than imported:
 * both suites describe one world, and a test file that reached into another
 * test file's module state would couple two runs that `node --test` executes in
 * one process.
 */

// Branded, as the sibling suite brands them: `snapshot()` takes a
// `Partial<SnapshotMetadata>`, whose ids are `LaneId`/`UserId`, and a branded id
// is assignable to `string`, so the read's own string fields still accept them.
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

/** Everything but the two clients, which every test below varies. */
const base = {
  accessToken: "token",
  workspaceId: "66666666-6666-4666-8666-666666666666",
  sessionId: "77777777-7777-4777-8777-777777777777",
  laneId: MY_LANE,
  viewerId: VIEWER,
  lanes: LANES,
  commands: COMMANDS,
} as const;

test("every other lane is read, and the person's own lane is not", async () => {
  const asked: string[] = [];
  const limits: (number | undefined)[] = [];
  const result = await readIncomingChanges({
    ...base,
    client: {
      readSnapshots: async (_token, _workspace, _session, laneId, limit) => {
        asked.push(laneId);
        limits.push(limit);
        return { ok: true, value: [] };
      },
    },
    bridge: undefined,
  });
  assert.deepEqual(asked, [OTHER_LANE]);
  // One page of ten: the read asks for it, and the route still owns the clamp.
  assert.deepEqual(limits, [10]);
  assert.equal(result.ok, true);
});

test("a reviewed snapshot is diffed by commit, and a missing commit blocks apply", async () => {
  const diffs: { baseCommit: string; headCommit: string | undefined }[] = [];
  const result = await readIncomingChanges({
    ...base,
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
  });
  assert.equal(result.ok, true);
  // A published snapshot has no worktree here, so the only honest diff is
  // commit-to-commit: both commits named, no path.
  assert.deepEqual(diffs, [{ baseCommit: "a".repeat(40), headCommit: "b".repeat(40) }]);
  const row = result.ok ? result.value.rows[0] : undefined;
  assert.deepEqual(row?.verbs, []);
  assert.equal(
    row?.blocked,
    "Apply is unavailable: this snapshot's commit is not on this machine.",
  );
});

test("no bridge is said, not guessed", async () => {
  const result = await readIncomingChanges({
    ...base,
    client: {
      readSnapshots: async () => ({
        ok: true,
        value: [snapshot({ state: "reviewed", reviewedBy: AUTHOR })],
      }),
    },
    bridge: undefined,
  });
  const row = result.ok ? result.value.rows[0] : undefined;
  assert.equal(row?.blocked, "Apply needs the local bridge, which is not running.");
});

test("an applied snapshot is not diffed: the work already landed", async () => {
  let asked = 0;
  const result = await readIncomingChanges({
    ...base,
    client: {
      readSnapshots: async () => ({
        ok: true,
        value: [snapshot({ state: "applied", appliedLaneId: MY_LANE, appliedResult: "ok" })],
      }),
    },
    bridge: {
      gitDiff: async () => {
        asked += 1;
        throw new BridgeError("internal", "x");
      },
    },
  });
  assert.equal(asked, 0);
  assert.equal(result.ok, true);
});

test("a lane that cannot be read fails the read instead of painting a partial truth", async () => {
  const result = await readIncomingChanges({
    ...base,
    client: {
      readSnapshots: async () => ({
        ok: false,
        failure: { kind: "unavailable", message: "the control plane did not answer" },
      }),
    },
    bridge: undefined,
  });
  assert.equal(result.ok, false);
});

test("a refusal that is not git_missing is the repository's failure, and a bug is not swallowed", async () => {
  // `git_missing` is the one bridge code that means "that object is not in this
  // repository". Every other refusal says the repository would not answer, and
  // reporting it as an absent commit would put the wrong sentence on the row —
  // the sentence that decides whether apply is offered.
  const failed = await readIncomingChanges({
    ...base,
    client: {
      readSnapshots: async () => ({
        ok: true,
        value: [snapshot({ state: "reviewed", reviewedBy: AUTHOR })],
      }),
    },
    bridge: {
      gitDiff: async () => {
        throw new BridgeError("internal", "the repository did not answer", undefined, {
          gitCode: "git_failed",
        });
      },
    },
  });
  const row = failed.ok ? failed.value.rows[0] : undefined;
  assert.deepEqual(row?.verbs, []);
  assert.equal(row?.blocked, "Apply is unavailable: the local repository could not be read.");

  // An error the bridge never threw is this code's bug, not a fact about the
  // snapshot. Turning it into an absent diff would hide the bug behind a row
  // that looks like every other unreadable commit.
  await assert.rejects(
    readIncomingChanges({
      ...base,
      client: {
        readSnapshots: async () => ({
          ok: true,
          value: [snapshot({ state: "reviewed", reviewedBy: AUTHOR })],
        }),
      },
      bridge: {
        gitDiff: async () => {
          throw new TypeError("a bug, not a refusal");
        },
      },
    }),
    TypeError,
  );
});
