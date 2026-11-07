import type { SnapshotMetadata } from "@codehaven/contracts";

/**
 * Incoming changes: what other lanes have published, as data.
 *
 * WHY THIS IS A PURE MODEL AND NOT A WEBVIEW
 *
 * The same division `mission-control.ts` uses: the surface is derived here and
 * painted by a host adapter, so "the view says why apply is not offered" is a
 * testable claim rather than a screenshot. Every row and every sentence below
 * is a function of the arguments, which is what lets a test cover each state
 * the lifecycle can be in.
 *
 * WHAT IT MAY KNOW, AND WHAT IT MAY NOT
 *
 * Two inputs, and no third. The server's `SnapshotMetadata` — the state and the
 * evidence each transition left behind — and this machine's answer about the
 * diff, or its absence. It never reads a clock, never touches the editor, never
 * runs Git, and never derives a lifecycle state from a local fact: the state is
 * the server's, and `diff` is the only thing added here, labelled as this
 * machine's own reading.
 *
 * WHY `appliedLaneId` IS THE WHOLE POINT
 *
 * "Applied" is not one fact. A snapshot applied into the person's own lane is
 * work they can see; one applied into someone else's is work they cannot. The
 * two rows must differ, and only `appliedLaneId` can tell them apart.
 *
 * WHY APPLY IS GATED ON THE DIFF
 *
 * A published snapshot lives on the publisher's machine. Here its commit may be
 * absent, and offering `apply` for a commit this disk does not have would be
 * offering a merge that cannot run. So a row offers `apply` only when a diff was
 * actually computed, and otherwise carries one sentence saying why — the
 * commit is not local, the bridge is not running, this machine has no folder
 * open, the bridge holds no approved root for the one it has, the repository
 * would not answer, or nobody asked.
 */

/** The two things a person may do with an incoming snapshot. */
export type IncomingChangeVerb = "review" | "apply";

/**
 * The commands a row's verbs map to.
 *
 * Passed in rather than hard-coded so this model names no contribution: the
 * extension declares the commands, and the surface only has to point at them.
 */
export interface IncomingChangeCommands {
  readonly review: string;
  readonly apply: string;
}

/**
 * What this machine knows about a snapshot's changes.
 *
 * `computed` is a diff it actually read; `absent` is the reason it could not.
 * The absence is not "no changes" — an unasked diff and a snapshot that changes
 * nothing are different facts, and only the first has a `why`. `preview` is the
 * third reading: not a diff, but what a merge would do, carried beside the diff
 * because a reviewed row needs both before it can offer apply honestly.
 */
export type IncomingChangeDiff =
  | {
      readonly kind: "computed";
      readonly fileCount: number;
      readonly insertions: number;
      readonly deletions: number;
      readonly changedPaths: readonly string[];
    }
  | {
      readonly kind: "absent";
      readonly why:
        | "commit_not_local"
        | "bridge_unavailable"
        | "git_failed"
        | "no_folder_open"
        | "no_matching_workspace";
    }
  | IncomingChangePreview;

/**
 * What a merge would do, computed in git's object store and nothing written.
 *
 * `resultCode` is carried because "no conflicts" and "the base is stale" both
 * have an empty path list and must not paint the same sentence. `targetDirty`
 * says the preview describes committed HEAD only.
 */
export type IncomingChangePreview = {
  readonly kind: "preview";
  readonly conflictedPaths: readonly string[];
  readonly targetDirty: boolean;
  readonly resultCode: "clean" | "conflicted" | "stale_base";
};

/**
 * A diff this machine read, or the reason it could not: never a preview.
 *
 * The two readings are carried in separate fields because a reviewed row needs
 * both — the diff to decide whether apply can run, the preview to say what the
 * merge would do — and a union in one field could hold only one of them.
 */
export type IncomingChangeDiffReading = Exclude<IncomingChangeDiff, IncomingChangePreview>;

/**
 * A diff this machine could not read, and the reason it may give.
 *
 * Named once, because `blockedFor` picks a sentence out of it and the read
 * builds it: a vocabulary spelled out in two places is a vocabulary that drifts.
 */
type AbsentDiff = Extract<IncomingChangeDiff, { readonly kind: "absent" }>;

/**
 * One row of the view.
 *
 * `label` is what a 200 px panel can show, `description` is the state in a
 * phrase, and `tooltip` is the whole story. `verbs` is empty when nothing can be
 * done, and `blocked` then says why in one sentence — a row never offers a verb
 * that would be refused, and never stays silent about the refusal either.
 * `preview` is present only when this machine computed one: an absent preview is
 * no sentence rather than a claim.
 */
export interface IncomingChangeRow {
  readonly id: string;
  readonly laneId: string;
  readonly baseCommit: string;
  readonly commit: string;
  readonly label: string;
  readonly description: string;
  readonly tooltip: string;
  readonly iconId: string;
  /** True only for a conflict in the person's own lane: a state to act on. */
  readonly warning: boolean;
  readonly verbs: readonly IncomingChangeVerb[];
  readonly blocked?: string;
  readonly preview?: string;
}

/**
 * Everything the view shows.
 *
 * `empty` is the sentence that explains an absent row set, and it is empty
 * exactly when there are rows: the two can never both be present, so a painter
 * may branch on either. `nextAction` always exists, because a view that says
 * nothing about what to do next has not answered its own question.
 */
export interface IncomingChangesPresentation {
  readonly title: string;
  readonly subtitle: string;
  readonly rows: readonly IncomingChangeRow[];
  readonly empty: string;
  readonly nextAction: string;
  readonly commands: IncomingChangeCommands;
}

/** One lane the view may receive a snapshot from, and how to name it. */
export interface IncomingLane {
  readonly laneId: string;
  readonly label: string;
  readonly actorId: string;
}

/** One published snapshot, plus whatever this machine could learn about it. */
export interface IncomingSnapshot {
  readonly snapshot: SnapshotMetadata;
  /** Absent when nobody asked: a different fact from "no changes". */
  readonly diff?: IncomingChangeDiffReading;
  /** Absent when the preview was not asked for, or the bridge could not give one. */
  readonly preview?: IncomingChangePreview;
}

/**
 * What this machine's own lane is doing, read from its worktree.
 *
 * Only the worktree can answer either half: a lane is a worktree, and a
 * conflicted path is a fact about files on one machine that a stored list would
 * lose the moment the person resolved the first file.
 *
 * `mergePending` is `MERGE_HEAD`. It is the difference between "your lane
 * contains this work" and "the merge is staged and waiting for you to commit
 * it", and `apply` runs `merge --no-commit` on purpose — so a clean apply
 * leaves it true until the person commits.
 */
export interface IncomingLaneState {
  readonly conflictedPaths: readonly string[];
  readonly mergePending: boolean;
}

/** Everything the model is allowed to know. */
export interface IncomingChangesInput {
  /** The lane the person is working in: snapshots from it are not incoming. */
  readonly laneId: string;
  /** The person reading the view; their own snapshots cannot be self-reviewed. */
  readonly viewerId: string;
  readonly lanes: readonly IncomingLane[];
  readonly snapshots: readonly IncomingSnapshot[];
  /**
   * Absent when no bridge is running, or when it could not be asked.
   *
   * Optional rather than defaulted to `mergePending: false`, because "no merge
   * is pending" and "nobody could tell" are different facts and only the first
   * may be painted. Absent keeps the old wording, which claims only what the
   * server recorded.
   */
  readonly laneState?: IncomingLaneState;
  readonly commands: IncomingChangeCommands;
}

const TITLE = "Incoming changes";

const EMPTY = "No other lane has published a snapshot in this session.";
const NEXT_PUBLISH = "Publish a snapshot from another lane to see it here.";
const NEXT_REVIEW = "Review a published snapshot to make it applicable.";
const NEXT_APPLY = "Apply a reviewed snapshot to bring its changes into your lane.";
const NEXT_RESOLVE = "Resolve the conflicted files in your lane.";
const NEXT_SETTLED = "Nothing to do: every incoming snapshot has already been applied.";
/**
 * What a signed-out surface says: no read happened, so nothing was learned.
 *
 * This is not `EMPTY`. "No other lane has published a snapshot" is a claim
 * about the server, and a signed-out editor has no read with which to make it —
 * the same refusal `readIncomingChanges` would not paper over with a zero-row
 * paint. A sign-out erases the previous credential's rows with this instead.
 */
const EMPTY_SIGNED_OUT = "Nothing was read: you are signed out.";
const NEXT_SIGN_IN = "Sign in again to read what other lanes published.";

const BLOCKED_SELF_REVIEW = "Only another member can review your snapshot.";
const BLOCKED_COMMIT_NOT_LOCAL =
  "Apply is unavailable: this snapshot's commit is not on this machine.";
const BLOCKED_BRIDGE = "Apply needs the local bridge, which is not running.";
/**
 * The two configuration facts that are not "the bridge is down".
 *
 * A bridge that is running but holds no approved root for this folder, and a
 * machine with no folder open at all, send the person to two different places;
 * `BLOCKED_BRIDGE` would send both of them to start something already started.
 * Both sentences name the configuration fact and the action, and neither a root
 * path nor a workspace id — a path can be a secret, and a refused path must not
 * appear on the surface either (§5.3).
 */
const BLOCKED_NO_FOLDER_OPEN = "Apply is unavailable: no workspace folder is open in the editor.";
const BLOCKED_NO_MATCHING_WORKSPACE =
  "Apply is unavailable: the local bridge has no approved workspace for this folder. Start the bridge against this folder, then try again.";
const BLOCKED_GIT = "Apply is unavailable: the local repository could not be read.";
const BLOCKED_UNREAD = "Apply is unavailable: this machine could not read the snapshot's changes.";
const BLOCKED_STALE_BASE = "This snapshot's base is not in your lane; applying it would be refused";
const BLOCKED_CONFLICT = "Resolve the conflicted files in your lane; this record stays conflicted.";
/**
 * A clean apply leaves the merge staged and uncommitted, so "applied" alone
 * describes work that is not in the lane's history yet. This is the sentence
 * that says so, and it is only painted when the worktree confirmed it.
 */
const MERGED_UNCOMMITTED = "Merged into your lane; commit to finish";
/** The lane holds no merge at all: the apply was committed, or the merge aborted. */
const UNMERGED_NONE = "Your lane has no merge in progress and no unmerged files.";
/** Every side is resolved and only the commit is left. */
const UNMERGED_STAGED =
  "Every conflicted file is resolved; the merge is staged, so commit to finish it.";

/** How many changed paths a tooltip names before it counts the rest. */
const TOOLTIP_PATHS = 5;

/** A stable, short name for an identifier, so a row stays readable. */
const shortId = (id: string): string => id.slice(0, 8);

const byText = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/** A count with its noun, so a row never says "1 files". */
const counted = (count: number, noun: string): string =>
  `${count} ${count === 1 ? noun : `${noun}s`}`;

/** What one row decides, before the sentences are assembled. */
interface Decision {
  readonly verbs: readonly IncomingChangeVerb[];
  readonly description: string;
  readonly iconId: string;
  readonly warning: boolean;
  /** True for a conflict this person has to resolve in their own lane. */
  readonly conflictInMyLane: boolean;
  readonly blocked?: string;
  /** What the lane's own worktree says is still unmerged. Tooltip only. */
  readonly unmerged?: string;
}

/** The sentence an absent diff implies, in the bridge's own vocabulary. */
const blockedFor = (why: AbsentDiff["why"]): string => {
  switch (why) {
    case "commit_not_local":
      return BLOCKED_COMMIT_NOT_LOCAL;
    case "bridge_unavailable":
      return BLOCKED_BRIDGE;
    case "no_folder_open":
      return BLOCKED_NO_FOLDER_OPEN;
    case "no_matching_workspace":
      return BLOCKED_NO_MATCHING_WORKSPACE;
    case "git_failed":
      return BLOCKED_GIT;
  }
};

/**
 * What the lane's worktree says is left, or nothing when nobody could ask.
 *
 * Three facts, three sentences: files still unmerged, everything resolved but
 * the merge staged, and no merge at all. The last is not an absence — the
 * record still says `conflicted`, so a lane with no merge on disk was committed
 * or aborted, and a person reading the row should be told which state they are
 * actually in rather than left with a record that reads as unresolved.
 */
const unmergedSentence = (laneState: IncomingLaneState | undefined): string | undefined => {
  if (laneState === undefined) {
    return undefined;
  }
  if (laneState.conflictedPaths.length > 0) {
    return `Your lane still has ${counted(laneState.conflictedPaths.length, "unmerged file")}: ${listed(laneState.conflictedPaths)}.`;
  }
  return laneState.mergePending ? UNMERGED_STAGED : UNMERGED_NONE;
};

/**
 * The rules table, as one function.
 *
 * One branch per state the server can return, in the order a person meets them:
 * what is still reviewable, what is reviewed and applicable here, what has
 * landed, and what went wrong. `merged` and `local` fall through to the default
 * on purpose — no transition writes `merged`, and a `local` snapshot never
 * leaves the machine that took it — so both are information with no verbs
 * rather than a fifth set of rules to keep in step.
 *
 * `laneState` may only refine a row, never create one: it is this machine's
 * answer about its own lane, so it can say what is left to do after an apply or
 * a conflict, and it says nothing at all when no bridge answered.
 */
const decide = (
  snapshot: SnapshotMetadata,
  laneId: string,
  viewerId: string,
  diff: IncomingSnapshot["diff"],
  preview: IncomingChangePreview | undefined,
  laneState: IncomingLaneState | undefined,
): Decision => {
  switch (snapshot.state) {
    case "published":
      return snapshot.authorId === viewerId
        ? {
            verbs: [],
            description: "Published by you",
            iconId: "git-pull-request",
            warning: false,
            conflictInMyLane: false,
            blocked: BLOCKED_SELF_REVIEW,
          }
        : {
            verbs: ["review"],
            description: "Published — waiting for review",
            iconId: "git-pull-request",
            warning: false,
            conflictInMyLane: false,
          };
    case "reviewed": {
      // Every absence has its own sentence, and only one presence: only a diff
      // this machine actually read may be applied. A stale base is its own
      // absence: apply would refuse it, so the row must not offer apply and must
      // not claim the merge is clean either.
      const blocked =
        preview?.resultCode === "stale_base"
          ? BLOCKED_STALE_BASE
          : diff === undefined
            ? BLOCKED_UNREAD
            : diff.kind === "absent"
              ? blockedFor(diff.why)
              : undefined;
      const ready = blocked === undefined;
      return {
        verbs: ready ? ["apply"] : [],
        description: ready ? "Ready to apply" : "Reviewed — cannot apply here",
        iconId: "git-pull-request",
        warning: false,
        conflictInMyLane: false,
        ...(blocked === undefined ? {} : { blocked }),
      };
    }
    case "applied": {
      const mine = snapshot.appliedLaneId === laneId;
      // Only the lane's own worktree can say whether the merge was committed,
      // and only an absent answer may fall back to the wording that claims no
      // more than the server recorded.
      const uncommitted = mine && laneState?.mergePending === true;
      return {
        verbs: [],
        description: !mine
          ? "Applied to another lane"
          : uncommitted
            ? MERGED_UNCOMMITTED
            : "Applied to your lane",
        iconId: "check",
        warning: false,
        conflictInMyLane: false,
      };
    }
    case "conflicted": {
      const mine = snapshot.appliedLaneId === laneId;
      if (!mine) {
        return {
          verbs: [],
          description: "Conflicts in another lane",
          iconId: "warning",
          warning: false,
          conflictInMyLane: false,
        };
      }
      const unmerged = unmergedSentence(laneState);
      return {
        verbs: [],
        description: "Conflicted in your lane",
        iconId: "warning",
        warning: true,
        conflictInMyLane: true,
        blocked: BLOCKED_CONFLICT,
        ...(unmerged === undefined ? {} : { unmerged }),
      };
    }
    default:
      return {
        verbs: [],
        description: "No action needed",
        iconId: "git-merge",
        warning: false,
        conflictInMyLane: false,
      };
  }
};

/** A diff this machine actually read. */
type ComputedDiff = Extract<IncomingChangeDiff, { readonly kind: "computed" }>;

/**
 * A bounded list of paths.
 *
 * The count is not decoration: "5 paths" and "5 paths and 300 more" are
 * different facts about a snapshot, and a tooltip that showed only the first
 * five would read as a small change.
 */
const listed = (paths: readonly string[]): string => {
  const shown = paths.slice(0, TOOLTIP_PATHS);
  const rest = paths.length - shown.length;
  return rest === 0 ? shown.join(", ") : `${shown.join(", ")} and ${rest} more`;
};

/** What changed, when this machine read the diff. Names, never content. */
const changedSentence = (diff: ComputedDiff): string[] => [
  `It changes ${counted(diff.fileCount, "file")}: ${counted(diff.insertions, "insertion")} and ${counted(diff.deletions, "deletion")}.`,
  ...(diff.changedPaths.length === 0 ? [] : [`Files: ${listed(diff.changedPaths)}.`]),
];

/**
 * The preview sentence, bounded the same way a tooltip is: five paths and a count.
 *
 * A stale base names no paths and is not "No conflicts": the merge was never
 * computed, because apply would refuse it. The dirty clause is not decoration —
 * a preview computed against HEAD while the lane holds uncommitted work
 * describes a merge that will not happen, and saying so is the difference
 * between a preview and a guess.
 */
const previewSentence = (preview: IncomingChangePreview): string => {
  if (preview.resultCode === "stale_base") {
    return BLOCKED_STALE_BASE;
  }
  const conflict =
    preview.conflictedPaths.length === 0
      ? "No conflicts"
      : `${counted(preview.conflictedPaths.length, "file")} would conflict: ${listed(preview.conflictedPaths)}`;
  return preview.targetDirty ? `${conflict}; your uncommitted changes are not included` : conflict;
};

/** One row, with its label, its state phrase, and the whole story in the tooltip. */
const rowOf = (
  entry: IncomingSnapshot,
  laneLabel: string,
  decision: Decision,
): IncomingChangeRow => {
  const { snapshot, diff } = entry;
  const files = diff === undefined || diff.kind !== "computed" ? undefined : diff.fileCount;
  return {
    id: snapshot.snapshotId,
    laneId: snapshot.laneId,
    baseCommit: snapshot.baseCommit,
    commit: snapshot.commit,
    label:
      files === undefined
        ? `${laneLabel} · ${shortId(snapshot.snapshotId)}`
        : `${laneLabel} · ${counted(files, "file")}`,
    description: decision.description,
    tooltip: [
      `${shortId(snapshot.snapshotId)} from ${laneLabel}, ${snapshot.createdAt}.`,
      `${decision.description}.`,
      ...(diff === undefined || diff.kind !== "computed" ? [] : changedSentence(diff)),
      ...(snapshot.reviewedBy === null ? [] : [`Reviewed by ${snapshot.reviewedBy}.`]),
      ...(decision.blocked === undefined ? [] : [decision.blocked]),
      // The lane's own answer goes last: it is the only clause that describes
      // the files on this machine right now rather than what was recorded.
      ...(decision.unmerged === undefined ? [] : [decision.unmerged]),
    ].join(" "),
    iconId: decision.iconId,
    warning: decision.warning,
    verbs: decision.verbs,
    ...(decision.blocked === undefined ? {} : { blocked: decision.blocked }),
    ...(entry.preview === undefined ? {} : { preview: previewSentence(entry.preview) }),
  };
};

/** The next action, in the order the plan states, and never invented. */
const nextActionOf = (rows: readonly IncomingChangeRow[], conflict: boolean): string => {
  if (rows.length === 0) {
    return NEXT_PUBLISH;
  }
  if (rows.some((row) => row.verbs.includes("review"))) {
    return NEXT_REVIEW;
  }
  if (rows.some((row) => row.verbs.includes("apply"))) {
    return NEXT_APPLY;
  }
  return conflict ? NEXT_RESOLVE : NEXT_SETTLED;
};

/**
 * Derive the view.
 *
 * Rows are the other lanes' snapshots, newest first, tie-broken by id
 * descending — the order the adapter's own `list` returns, so two lanes' pages
 * interleave the way one lane's page is ordered. The person's own lane is not
 * incoming to itself and is filtered out before anything is decided.
 */
export const deriveIncomingChanges = (input: IncomingChangesInput): IncomingChangesPresentation => {
  const labels = new Map(input.lanes.map((lane) => [lane.laneId, lane.label]));
  const labelOf = (laneId: string): string => labels.get(laneId) ?? shortId(laneId);

  const incoming = input.snapshots
    .filter((entry) => entry.snapshot.laneId !== input.laneId)
    .sort(
      (left, right) =>
        Date.parse(right.snapshot.createdAt) - Date.parse(left.snapshot.createdAt) ||
        byText(right.snapshot.snapshotId, left.snapshot.snapshotId),
    );

  let conflict = false;
  const rows = incoming.map((entry) => {
    const decision = decide(
      entry.snapshot,
      input.laneId,
      input.viewerId,
      entry.diff,
      entry.preview,
      input.laneState,
    );
    conflict = conflict || decision.conflictInMyLane;
    return rowOf(entry, labelOf(entry.snapshot.laneId), decision);
  });

  const laneCount = new Set(incoming.map((entry) => entry.snapshot.laneId)).size;

  return {
    title: TITLE,
    subtitle:
      rows.length === 0 ? "Nothing incoming" : `${rows.length} from ${counted(laneCount, "lane")}`,
    rows,
    empty: rows.length === 0 ? EMPTY : "",
    nextAction: nextActionOf(rows, conflict),
    commands: input.commands,
  };
};

/**
 * The presentation a sign-out paints over a list it had already shown.
 *
 * WHY A FACTORY AND NOT A ZERO-SNAPSHOT DERIVE
 *
 * `deriveIncomingChanges` with nothing in it would say "no other lane has
 * published a snapshot in this session" — the one claim a signed-out editor
 * cannot make, because no read established it. And leaving the previous rows
 * standing is worse: lane labels, snapshot ids and timestamps from a session
 * nobody here is signed into. So the surface gets a defined presentation of its
 * own, in the shape the painter already understands: `empty` beside zero rows,
 * a next action a signed-out person can actually take, and no row. The sentences
 * are the model's, exactly as `deriveIncomingChanges` owns every other sentence
 * on this surface; the caller only decides when to paint it.
 */
export const signedOutIncomingChanges = (
  commands: IncomingChangeCommands,
): IncomingChangesPresentation => ({
  title: TITLE,
  subtitle: "Signed out",
  rows: [],
  empty: EMPTY_SIGNED_OUT,
  nextAction: NEXT_SIGN_IN,
  commands,
});
