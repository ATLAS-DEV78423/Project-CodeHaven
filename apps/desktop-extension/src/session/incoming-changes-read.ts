import type { SessionId, SnapshotMetadata, WorkspaceId } from "@codehaven/contracts";
import type { BridgeClient } from "../bridge-client/client.ts";
import { BridgeError } from "../bridge-client/errors.ts";
import type { ApiClient, ApiResult } from "./api-client.ts";
import {
  deriveIncomingChanges,
  type IncomingChangeCommands,
  type IncomingChangeDiff,
  type IncomingChangesPresentation,
  type IncomingLane,
  type IncomingSnapshot,
} from "./incoming-changes.ts";

/**
 * The read that feeds the incoming-changes model.
 *
 * WHY THE CLIENTS ARE ARGUMENTS
 *
 * Two effects, two injections: one `GET` per other lane, one `git.diff` per
 * snapshot that could still be acted on. A function that reached for the
 * network and the bridge itself would need a server to test, and the test that
 * runs against a real server (Task 6) would need a fake — one of the two would
 * always be the weaker suite. Injected, the unit test needs neither and the
 * live test uses the real ones.
 *
 * WHY THE FIRST FAILED LANE READ ENDS THE READ
 *
 * A partial read is not the truth. A surface painted from three lanes out of
 * four reads as "nothing from the fourth", which is a claim the server never
 * made. `control-plane.ts` states the same rule for its own fan-out: the first
 * refusal that is not "there is nothing here" is the answer.
 *
 * WHY ONLY PUBLISHED AND REVIEWED SNAPSHOTS ARE DIFFED
 *
 * An `applied` or `conflicted` snapshot already landed, so its diff is a round
 * trip whose answer nothing on the row reads. The two states that can still be
 * acted on are the two that need this machine's answer.
 *
 * WHY THE DIFF IS COMMIT-TO-COMMIT
 *
 * A snapshot outlives the worktree it was taken from — it may have been
 * published from another machine entirely — so there is no worktree path to
 * give. `baseCommit..headCommit` is the only diff that can describe one, and it
 * is why `git.diff` takes `headCommit` at all.
 *
 * ONE PAGE OF TEN, PER LANE
 *
 * The page is this read's decision to ask for — `readSnapshots` takes a `limit`
 * — while the ceiling stays the server's, which clamps whatever number it is
 * handed. Ten is small on purpose; `PAGE` below says what a page costs.
 */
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

/**
 * One page per lane.
 *
 * Every snapshot on the page that could still be acted on costs one `git.diff`
 * round trip, and this read runs on a paint. The route's default of 50 would
 * make a lane with twenty unreviewed snapshots twenty subprocesses per paint.
 */
const PAGE = 10;

/** A snapshot whose state still has something to do to it. */
const actionable = (snapshot: SnapshotMetadata): boolean =>
  snapshot.state === "published" || snapshot.state === "reviewed";

/**
 * What this machine can say about one snapshot's changes.
 *
 * `git_missing` is the bridge's own word for "that object is not in this
 * repository" — the fact a row turns into "this snapshot's commit is not on
 * this machine", which is why apply is not offered. Any other refusal is a
 * repository this machine could not read, a different sentence that must not be
 * reported as the first. An error the bridge never threw is a bug in this code
 * and propagates: dressing it as an absent diff would hide it behind a row that
 * looks like every other unreadable commit.
 */
const diffOf = async (
  input: ReadIncomingChangesInput,
  snapshot: SnapshotMetadata,
): Promise<IncomingChangeDiff> => {
  if (input.bridge === undefined) {
    return { kind: "absent", why: "bridge_unavailable" };
  }
  try {
    const diff = await input.bridge.gitDiff({
      // The session the extension holds carries these as strings; a bridge
      // payload carries the contract's branded ids. This is the boundary where
      // one becomes the other — the same cast `activate.ts` makes when it turns
      // a session into a payload — and it is the only one in this file.
      workspaceId: input.workspaceId as WorkspaceId,
      sessionId: input.sessionId as SessionId,
      laneId: snapshot.laneId,
      baseCommit: snapshot.baseCommit,
      // The commit, not the worktree: a snapshot may have outlived the worktree
      // it was taken from, which is exactly the case this surface is for.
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
    const gitCode = error.details?.gitCode;
    return { kind: "absent", why: gitCode === "git_missing" ? "commit_not_local" : "git_failed" };
  }
};

/**
 * Read every other lane, ask this machine about each actionable snapshot, and
 * derive the presentation.
 *
 * Lanes are read in parallel because the reads are independent and one paint
 * should cost one round trip's latency, not one per lane. Diffs are parallel for
 * the same reason. Nothing is cached: a read is a snapshot of the server's
 * answer, and a caller that wants a newer one calls again.
 */
export const readIncomingChanges = async (
  input: ReadIncomingChangesInput,
): Promise<ApiResult<IncomingChangesPresentation>> => {
  const others = input.lanes.filter((lane) => lane.laneId !== input.laneId);
  const pages = await Promise.all(
    others.map((lane) =>
      input.client.readSnapshots(
        input.accessToken,
        input.workspaceId,
        input.sessionId,
        lane.laneId,
        PAGE,
      ),
    ),
  );

  const published: SnapshotMetadata[] = [];
  for (const page of pages) {
    if (!page.ok) {
      return page;
    }
    published.push(...page.value);
  }

  const snapshots = await Promise.all(
    published.map(
      async (snapshot): Promise<IncomingSnapshot> =>
        actionable(snapshot) ? { snapshot, diff: await diffOf(input, snapshot) } : { snapshot },
    ),
  );

  return {
    ok: true,
    value: deriveIncomingChanges({
      laneId: input.laneId,
      viewerId: input.viewerId,
      lanes: input.lanes,
      snapshots,
      commands: input.commands,
    }),
  };
};
