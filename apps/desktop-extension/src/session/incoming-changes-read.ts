import type { LaneId, SessionId, SnapshotMetadata, WorkspaceId } from "@codehaven/contracts";
import type { BridgeClient } from "../bridge-client/client.ts";
import { BridgeError } from "../bridge-client/errors.ts";
import type { ApiClient, ApiResult } from "./api-client.ts";
import type { BridgeWorkspaceChoice } from "./bridge-workspace.ts";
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
  Partial<Pick<BridgeClient, "fetchSnapshot">> &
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
export type ReadIncomingChangesInput = {
  readonly client: Pick<ApiClient, "readSnapshots">;
  readonly accessToken: string;
  /**
   * The API's tenant workspace id, from the credential. It is never addressed
   * to the bridge: the bridge accepts no workspace id it did not mint for an
   * approved root, and this id is not one it knows.
   */
  readonly apiWorkspaceId: string;
  readonly sessionId: string;
  readonly laneId: string;
  readonly viewerId: string;
  readonly lanes: readonly IncomingLane[];
  readonly commands: IncomingChangeCommands;
  readonly transportRemote?: string;
} & (
  | {
      /**
       * Absent when this machine cannot be asked at all: no bridge is running,
       * or one is running that `bridgeBlocked` says why it cannot be reached
       * from here. Absence of the bridge alone no longer implies the bridge is
       * down — that sentence sends a person to start a machine already running.
       */
      readonly bridge: undefined;
      /**
       * The resolver's own refusal, passed through rather than collapsed: no
       * folder is open and the open folder is not one the bridge approved are
       * two different fixes, and `diffOf` keeps them apart. Absent means the
       * first case — no bridge is running.
       */
      readonly bridgeBlocked?: Extract<BridgeWorkspaceChoice, { ok: false }>["reason"];
    }
  | {
      readonly bridge: IncomingBridge;
      /**
       * The id the bridge minted for the open folder's root, from its own
       * workspace list. Required beside a bridge and not optional: a bridge
       * call addressed by an id it did not mint is refused with
       * `invalid_request` / "the workspace is not approved", and a sentinel
       * would only make that look like an empty repository.
       */
      readonly bridgeWorkspaceId: WorkspaceId;
    }
);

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
 *
 * A bridge that was not passed at all is not one fact but three, and the row
 * says which: not running, no folder open, or a folder this bridge was never
 * started against. The last two come from the resolver's own reasons; only the
 * first may be called `bridge_unavailable`.
 */
const diffOf = async (
  input: ReadIncomingChangesInput,
  snapshot: SnapshotMetadata,
): Promise<IncomingChangeDiffReading> => {
  if (input.bridge === undefined) {
    // The resolver's reasons are already the surface's vocabulary — one
    // snake_case set on both sides, so the reason travels unchanged and there
    // is no mapping here to fall out of step with it.
    return {
      kind: "absent",
      why: input.bridgeBlocked ?? "bridge_unavailable",
    };
  }
  const diffInput = {
      // The bridge's own id for this machine's root, resolved by the caller
      // before this read was asked — a bridge call addressed by the tenant's
      // apiWorkspaceId is refused with `invalid_request`, "the workspace is not
      // approved". The branded type is why there is no cast here: the two ids
      // are different types now.
      workspaceId: input.bridgeWorkspaceId,
      sessionId: input.sessionId as SessionId,
      laneId: snapshot.laneId,
      baseCommit: snapshot.baseCommit,
      // The commit, not the worktree: a snapshot may have outlived the worktree
      // it was taken from, which is exactly the case this surface is for.
      headCommit: snapshot.commit,
    };
  try {
    let diff: Awaited<ReturnType<IncomingBridge["gitDiff"]>>;
    try {
      diff = await input.bridge.gitDiff(diffInput);
    } catch (error) {
      if (!(error instanceof BridgeError) || error.details?.gitCode !== "git_missing") throw error;
      if (input.bridge.fetchSnapshot === undefined) {
        return { kind: "absent", why: "commit_not_local" };
      }
      try {
        await input.bridge.fetchSnapshot({
          workspaceId: input.bridgeWorkspaceId,
          sessionId: input.sessionId as SessionId,
          laneId: snapshot.laneId,
          snapshotId: snapshot.snapshotId,
          remote: input.transportRemote ?? "origin",
        });
      } catch (fetchError) {
        if (!(fetchError instanceof BridgeError)) throw fetchError;
        return { kind: "absent", why: "commit_not_local" };
      }
      diff = await input.bridge.gitDiff(diffInput);
    }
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
  if (input.bridge === undefined) {
    return undefined;
  }
  const gitMergePreview = input.bridge.gitMergePreview;
  if (gitMergePreview === undefined) {
    return undefined;
  }
  try {
    const preview = await gitMergePreview({
      // The bridge id, as in `diffOf`: this payload goes to the same machine.
      workspaceId: input.bridgeWorkspaceId,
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
  if (input.bridge === undefined) {
    return undefined;
  }
  const gitLaneState = input.bridge.gitLaneState;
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
      // The bridge id, as in `diffOf`: this payload goes to the same machine.
      workspaceId: input.bridgeWorkspaceId,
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
        input.apiWorkspaceId,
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
