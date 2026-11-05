import type { LaneId, SessionId, SnapshotMetadata, WorkspaceId } from "@codehaven/contracts";
import type { BridgeClient } from "../bridge-client/client.ts";
import { BridgeError } from "../bridge-client/errors.ts";
import type { ApiClient, ApiResult } from "./api-client.ts";
import {
  deriveIncomingChanges,
  type IncomingChangeCommands,
  type IncomingChangeDiffReading,
  type IncomingChangePreview,
  type IncomingChangesPresentation,
  type IncomingLane,
  type IncomingLaneState,
  type IncomingSnapshot,
} from "./incoming-changes.ts";

/**
 * The bridge this read needs, plus an optional preview.
 *
 * The preview is optional so a bridge client that cannot preview still paints
 * the list: a missing sentence must never cost the person the surface. The real
 * `BridgeClient` has both.
 *
 * Exported because the shell's transport is the same selection: one spelling
 * here, so the two cannot drift the moment this read needs another method.
 */
export type IncomingBridge = Pick<BridgeClient, "gitDiff"> &
  Partial<Pick<BridgeClient, "gitMergePreview" | "gitLaneState">>;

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
 * WHY ONLY A REVIEWED SNAPSHOT IS PREVIEWED
 *
 * A preview answers "what would apply do", and apply is offered only on a
 * reviewed row whose diff this machine could read. Asking anywhere else buys a
 * sentence no row shows. A preview that fails is not a failed read: it costs
 * the sentence and leaves the list.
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
  readonly bridge: IncomingBridge | undefined;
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
): Promise<IncomingChangeDiffReading> => {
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
 * What a merge would do, when the bridge can say.
 *
 * A preview sits on top of a diff that was already read: a row without one
 * still shows its changes and still offers apply, so a bridge refusal here
 * degrades to no sentence instead of ending the read. That is not the rule for
 * lane reads — a partial list is a partial truth — but a missing courtesy must
 * not cost the person the list.
 *
 * A non-bridge error still propagates, for the same reason it does in `diffOf`:
 * an exception this code never expected is a bug, and a silent row would hide
 * it behind a surface that looks like every other unreadable commit.
 */
const previewOf = async (
  input: ReadIncomingChangesInput,
  snapshot: SnapshotMetadata,
): Promise<IncomingChangePreview | undefined> => {
  const gitMergePreview = input.bridge?.gitMergePreview;
  if (gitMergePreview === undefined) {
    return undefined;
  }
  try {
    const preview = await gitMergePreview({
      // The same boundary cast `diffOf` makes, and for the same reason.
      workspaceId: input.workspaceId as WorkspaceId,
      sessionId: input.sessionId as SessionId,
      sourceLaneId: snapshot.laneId,
      targetLaneId: input.laneId as LaneId,
      baseCommit: snapshot.baseCommit,
      snapshotCommit: snapshot.commit,
    });
    return {
      kind: "preview",
      conflictedPaths: preview.conflictedPaths,
      targetDirty: preview.targetDirty,
      resultCode: preview.resultCode,
    };
  } catch (error) {
    if (!(error instanceof BridgeError)) {
      throw error;
    }
    return undefined;
  }
};

/**
 * What this machine's own lane is doing, when a row will read it.
 *
 * One read for the whole lane, not one per row: `MERGE_HEAD` and the unmerged
 * set are properties of a worktree, and git allows only one merge in progress
 * there at a time, so asking per snapshot would cost a subprocess per row to
 * learn the same two facts.
 *
 * Asked only when a snapshot reports an apply or a conflict in this lane,
 * because those are the only rows that paint an answer. A page of published
 * work costs no round trip.
 *
 * A refusal degrades to no answer rather than ending the read, the same rule
 * `previewOf` follows: a missing courtesy must not cost the person the list.
 * The one difference is what absence means — `mergePending: false` is a claim
 * about the worktree, and an absent answer must not make it.
 */
const laneStateOf = async (
  input: ReadIncomingChangesInput,
  snapshots: readonly SnapshotMetadata[],
): Promise<IncomingLaneState | undefined> => {
  const gitLaneState = input.bridge?.gitLaneState;
  if (gitLaneState === undefined) {
    return undefined;
  }
  const read = snapshots.some(
    (snapshot) =>
      (snapshot.state === "applied" || snapshot.state === "conflicted") &&
      snapshot.appliedLaneId === input.laneId,
  );
  if (!read) {
    return undefined;
  }
  try {
    const state = await gitLaneState({
      // The same boundary cast `diffOf` makes, and for the same reason.
      workspaceId: input.workspaceId as WorkspaceId,
      sessionId: input.sessionId as SessionId,
      laneId: input.laneId as LaneId,
    });
    return { conflictedPaths: state.conflictedPaths, mergePending: state.mergePending };
  } catch (error) {
    if (!(error instanceof BridgeError)) {
      throw error;
    }
    return undefined;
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

  // Started once the pages are known, in parallel with the diffs: it reads the
  // same lane the diffs read, and nothing it answers decides whether a diff runs.
  const [snapshots, laneState] = await Promise.all([
    Promise.all(
      published.map(async (snapshot): Promise<IncomingSnapshot> => {
        if (!actionable(snapshot)) {
          return { snapshot };
        }
        const diff = await diffOf(input, snapshot);
        // Only a reviewed row can apply, and only a computed diff means this
        // machine holds the commit a preview would merge. Everywhere else a
        // preview is a round trip whose answer no row reads.
        if (snapshot.state !== "reviewed" || diff.kind !== "computed") {
          return { snapshot, diff };
        }
        const preview = await previewOf(input, snapshot);
        return preview === undefined ? { snapshot, diff } : { snapshot, diff, preview };
      }),
    ),
    laneStateOf(input, published),
  ]);

  return {
    ok: true,
    value: deriveIncomingChanges({
      laneId: input.laneId,
      viewerId: input.viewerId,
      lanes: input.lanes,
      snapshots,
      ...(laneState === undefined ? {} : { laneState }),
      commands: input.commands,
    }),
  };
};
