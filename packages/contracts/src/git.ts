import { z } from "zod";
import {
  deviceIdSchema,
  laneIdSchema,
  repoRelativePathSchema,
  sessionIdSchema,
  snapshotIdSchema,
  userIdSchema,
  workspaceIdSchema,
} from "./ids.ts";
import { snapshotMetadataSchema } from "./schemas.ts";

/** A Git object id accepted by the local bridge. This repository uses SHA-1 refs. */
export const gitCommitSchema = z.string().regex(/^[0-9a-f]{40}$/, "must be a lowercase Git commit");

/**
 * A remote this repository already has configured, by name.
 *
 * A URL never travels: a payload that could name a destination could point the
 * bridge at any host, and a `--upload-pack=` style value would be an argument.
 * The name is checked against `git remote` before it is used.
 */
export const gitRemoteNameSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "must be a configured remote name");

/**
 * The one ref a snapshot lives in, local or remote.
 *
 * Derived from the ids rather than carried, so two clients cannot disagree
 * about where a snapshot is, and a payload cannot choose a ref outside the
 * namespace.
 */
export const snapshotRefFor = (sessionId: string, laneId: string, snapshotId: string): string =>
  `refs/cosession/${sessionId}/${laneId}/${snapshotId}`;

const safeNameSchema = z
  .string()
  .min(1)
  .max(128)
  .refine(
    (value) =>
      !value.includes("\\") &&
      !value.includes("\0") &&
      !value.startsWith("/") &&
      !value.includes("..") &&
      value.split("/").every((segment) => segment !== "" && segment !== "." && segment !== ".."),
    "must be a safe managed name",
  );

/** A generated local branch name, without the `refs/heads/` prefix. */
export const managedBranchSchema = z
  .string()
  .min(1)
  .max(255)
  .refine(
    (value) =>
      /^codehaven\/[a-z0-9-]+\/[a-z0-9-]+$/.test(value) &&
      !value.includes("..") &&
      !value.includes("\\") &&
      !value.includes("\0"),
    "must be a managed branch",
  );

export const worktreeLabelSchema = safeNameSchema.regex(
  /^[a-z][a-z0-9-]*$/,
  "must be a managed label",
);

export const worktreeStateSchema = z.enum(["ready", "missing", "cleanup_pending"]);

export const gitResultCodeSchema = z.enum([
  "ok",
  "dirty",
  "detached",
  "missing_object",
  "stale_base",
  "unsafe_path",
  "unsafe_branch",
  "not_found",
  "git_failed",
  "recovery_required",
]);

export const recoveryJournalOperationSchema = z.enum(["create", "remove", "apply"]);
export const recoveryJournalStageSchema = z.enum([
  "preflight",
  "worktree_add",
  "worktree_remove",
  "verify",
  "apply_merge",
]);

/** An absolute path kept only in local bridge results and recovery records. */
export const localPathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine(
    (value) =>
      (value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith("\\\\")) &&
      ![...value].some((character) => (character.codePointAt(0) ?? 0) < 0x20),
    "must be an absolute local path",
  );

/**
 * One step of one recovery operation, as it was left on disk.
 *
 * The two apply fields are optional because this shape is a `strictObject` that
 * `GitRecoveryJournal.list()` parses on every read: a required field would make
 * every record CP6.1 already wrote unreadable, and `list()` throws rather than
 * skipping one. The refine keeps that optionality honest — a merge stage names
 * its snapshot and target lane, and a worktree record names neither, because a
 * record that cannot say what it was merging is a record nobody can act on.
 */
export const recoveryJournalRecordSchema = z
  .strictObject({
    journalId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    workspaceId: workspaceIdSchema,
    sessionId: sessionIdSchema,
    laneId: laneIdSchema,
    operation: recoveryJournalOperationSchema,
    stage: recoveryJournalStageSchema,
    branch: managedBranchSchema,
    baseCommit: gitCommitSchema,
    /** Present only for an `apply` record: the snapshot commit being merged. */
    snapshotCommit: gitCommitSchema.optional(),
    /** Present only for an `apply` record: the lane the snapshot merges into. */
    targetLaneId: laneIdSchema.optional(),
    localPath: localPathSchema,
    resultCode: gitResultCodeSchema,
    recordedAt: z.string().datetime({ offset: true }),
  })
  .refine((record) => {
    const namesApplyTarget =
      record.snapshotCommit !== undefined && record.targetLaneId !== undefined;
    if (record.stage === "apply_merge") {
      return record.operation === "apply" && namesApplyTarget;
    }
    return record.operation === "apply" || !namesApplyTarget;
  }, "an apply_merge record names its snapshot and target, a worktree record names neither");

/** The only worktree data safe to persist outside the bridge. */
export const laneWorktreeMetadataSchema = z.strictObject({
  label: worktreeLabelSchema,
  branch: managedBranchSchema,
  baseCommit: gitCommitSchema,
  state: worktreeStateSchema,
});

export const gitDiffPayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  baseCommit: gitCommitSchema,
  /**
   * The commit to compare against `baseCommit` instead of the working tree.
   *
   * A published snapshot has no worktree — it may have been removed after it was
   * taken — so a diff that can only compare against a working tree cannot
   * describe one at all. When this is absent nothing changes.
   */
  headCommit: gitCommitSchema.optional(),
});

export const gitDiffResultSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  baseCommit: gitCommitSchema,
  changedPaths: z.array(repoRelativePathSchema).max(4096),
  fileCount: z.number().int().nonnegative().max(4096),
  insertions: z.number().int().nonnegative().max(10_000_000),
  deletions: z.number().int().nonnegative().max(10_000_000),
  binaryFiles: z.number().int().nonnegative().max(4096),
  resultCode: z.literal("ok"),
});

/**
 * What a caller must supply to create one lane's managed worktree.
 *
 * There is deliberately no `label` here. The label is the bridge's own derived
 * name for the worktree — `lane-<first twelve characters of the lane id>` — and
 * `listWorktrees` reconstructs that value from the worktree's directory after a
 * restart, from nothing stored on the wire. A caller-supplied label would
 * therefore be a phantom input: validated, echoed once, and contradicted by
 * every later listing. So the bridge derives the label it returns
 * (`apps/local-agent-bridge/src/commands/worktree.ts`, `managedLabel`), and the
 * only place a label travels is the metadata it answers with.
 */
export const worktreeCreatePayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  baseCommit: gitCommitSchema,
});

export const worktreeCreateResultSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  metadata: laneWorktreeMetadataSchema,
  path: localPathSchema,
  resultCode: z.literal("ok"),
});

export const worktreeListPayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
});

export const localWorktreeSchema = z.strictObject({
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  metadata: laneWorktreeMetadataSchema,
  path: localPathSchema,
});

export const worktreeListResultSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  worktrees: z.array(localWorktreeSchema).max(1024),
});

export const worktreeRemovePayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
});

export const worktreeRemoveResultSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  resultCode: z.literal("ok"),
});

/**
 * What a caller must supply to turn a lane worktree into a snapshot.
 *
 * `authorId` and `deviceId` travel here because the bridge has no identity of
 * its own: a bridge-minted id would be a lie about who wrote the commit, and
 * `snapshotMetadataSchema` requires both. `baseCommit` is the commit the lane
 * was created from, verified by the bridge rather than read back from a
 * worktree listing, whose `baseCommit` is the worktree's current head.
 */
export const snapshotCreatePayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  snapshotId: snapshotIdSchema,
  baseCommit: gitCommitSchema,
  authorId: userIdSchema,
  deviceId: deviceIdSchema,
  idempotencyKey: z.string().min(1).max(128),
});

/** A snapshot, described by ids and commits only: no path, no source, no diff. */
export const snapshotCreateResultSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  metadata: snapshotMetadataSchema,
  resultCode: z.literal("ok"),
});

/**
 * What a caller must supply to merge one lane's snapshot into another lane.
 *
 * Both commits are named because both are checked: `snapshotCommit` must be the
 * commit the source lane published, and `baseCommit` must still be the target
 * lane's base. A moved base is refused rather than merged, so a caller that
 * omits the base would leave the bridge guessing what "the same starting point"
 * means.
 */
export const applyPayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  sourceLaneId: laneIdSchema,
  targetLaneId: laneIdSchema,
  baseCommit: gitCommitSchema,
  snapshotCommit: gitCommitSchema,
});

/**
 * Whether an apply outcome is coherent.
 *
 * One function, used by `applyResultSchema` and by the record payload, because
 * "a conflicted apply names the paths" is one rule and two copies of it would
 * eventually disagree about an empty list.
 */
export const applyOutcomeAgrees = (outcome: {
  readonly resultCode: "ok" | "conflicted";
  readonly conflictedPaths: readonly string[];
}): boolean => (outcome.resultCode === "conflicted") === outcome.conflictedPaths.length > 0;

/**
 * The outcome of an apply: a clean merge, or a conflict a person must resolve.
 *
 * A conflict is not a failure — the merge succeeded and left both sides intact —
 * so it is returned rather than thrown. The refine is what makes the result
 * actionable: `conflictedPaths` is empty exactly when the result is `"ok"`, so
 * a `"conflicted"` result always tells a person where to look.
 */
export const applyResultSchema = z
  .strictObject({
    workspaceId: workspaceIdSchema,
    sessionId: sessionIdSchema,
    sourceLaneId: laneIdSchema,
    targetLaneId: laneIdSchema,
    baseCommit: gitCommitSchema,
    snapshotCommit: gitCommitSchema,
    conflictedPaths: z.array(repoRelativePathSchema).max(4096),
    resultCode: z.enum(["ok", "conflicted"]),
  })
  .refine(applyOutcomeAgrees, "a conflicted apply names the paths, an ok apply names none");

/**
 * A merge computed in the object store, for a person to look at before applying.
 *
 * `targetDirty` is part of the result rather than a refusal: a preview is a read,
 * and refusing to read because the lane has uncommitted work would hide the very
 * conflict the person is trying to see. It is reported so the surface can say the
 * preview describes committed HEAD only.
 *
 * `resultCode` is `"clean" | "conflicted" | "stale_base"` and never `"ok"`,
 * deliberately: nothing was applied, so a word that reads like success would be
 * a lie.
 *
 * `"stale_base"` is the third outcome because `apply` refuses a base that is no
 * longer an ancestor before it merges anything. A preview that answered
 * `"clean"` for that payload would promise a merge `apply` then refuses, which
 * is worse than no preview at all — so the preview runs the same ancestry check
 * and says the same word.
 */
export const gitMergePreviewResultSchema = z
  .strictObject({
    workspaceId: workspaceIdSchema,
    sessionId: sessionIdSchema,
    sourceLaneId: laneIdSchema,
    targetLaneId: laneIdSchema,
    baseCommit: gitCommitSchema,
    snapshotCommit: gitCommitSchema,
    treeOid: gitCommitSchema,
    conflictedPaths: z.array(repoRelativePathSchema).max(4096),
    targetDirty: z.boolean(),
    resultCode: z.enum(["clean", "conflicted", "stale_base"]),
  })
  .refine(
    (preview) =>
      (preview.resultCode === "conflicted") === preview.conflictedPaths.length > 0 &&
      (preview.resultCode === "stale_base") ===
        (preview.conflictedPaths.length === 0 && preview.resultCode !== "clean"),
    "a conflicted preview names the paths; a clean or stale-base preview names none",
  );

/** What a caller must supply to compute a merge without performing it. */
export const gitMergePreviewPayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  sourceLaneId: laneIdSchema,
  targetLaneId: laneIdSchema,
  baseCommit: gitCommitSchema,
  snapshotCommit: gitCommitSchema,
});

/** What a caller must supply to read the state of one lane's worktree. */
export const laneStatePayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
});

/**
 * The two facts about a lane that only its own worktree can answer.
 *
 * `git.status` reports the repository root, not a lane, so it cannot answer
 * either: a lane is a worktree and these are properties of that worktree.
 *
 * `conflictedPaths` is derived here rather than stored on the server, because a
 * conflicted path is a fact about files on one machine — and a stored copy would
 * go stale the moment the person resolved the first file.
 *
 * `mergePending` is `MERGE_HEAD` being present. It is the difference between
 * "your lane contains this work" and "the merge is staged and waiting for you to
 * commit it", and `apply` runs `merge --no-commit` on purpose, so every clean
 * apply leaves it true until the person commits.
 */
export const laneStateResultSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  conflictedPaths: z.array(repoRelativePathSchema).max(4096),
  mergePending: z.boolean(),
});

/** The most snapshots one list answers; a larger `limit` is clamped, not an error. */
export const SNAPSHOT_PAGE_LIMIT = 100;

/**
 * The reasons a snapshot transition is refused for state, not for permission.
 *
 * A closed set like `laneEventConflictSchema`, because the route puts one in
 * `details.reason` and a client branches on it without matching prose.
 *
 * A snapshot id is the table's primary key, so an id reused outside its own
 * `(lane, idempotency_key)` row is refused as `snapshot_id_reused` rather than
 * surfacing as a constraint violation.
 */
export const snapshotConflictSchema = z.enum([
  "idempotency_key_reused",
  "snapshot_id_reused",
  "not_published",
  "already_reviewed",
  "not_reviewed",
  "already_applied",
  "not_conflicted",
]);
export type SnapshotConflict = z.infer<typeof snapshotConflictSchema>;

/**
 * What a caller publishes: the bridge's metadata minus the three ids the path
 * already names and minus `state` and its evidence, which the server sets.
 *
 * Derived from `snapshotMetadataSchema` rather than restated, so a field added
 * to the metadata cannot be silently omitted from the publish body.
 */
export const snapshotPublishPayloadSchema = snapshotMetadataSchema.omit({
  workspaceId: true,
  sessionId: true,
  laneId: true,
  state: true,
  // The server sets the evidence, exactly as it sets `state`: a body that could
  // name its own reviewer is a body that could approve itself.
  reviewedBy: true,
  appliedLaneId: true,
  appliedResult: true,
  // Same rule, and the same trap: a publish body that could name its own
  // resolution would let a publisher claim a conflict was settled in a lane it
  // never touched.
  resolvedAt: true,
});

/** The stored snapshot, after any transition. */
export const snapshotResultSchema = z.strictObject({
  snapshot: snapshotMetadataSchema,
});

/** One lane's snapshots, newest first. */
export const snapshotListResultSchema = z.strictObject({
  snapshots: z.array(snapshotMetadataSchema).max(SNAPSHOT_PAGE_LIMIT),
});

/**
 * What the target lane's actor records after a local apply.
 *
 * The commits and the base are not repeated: the server already stores them
 * from the publish, and a body that could restate them is a body that could
 * disagree with the row.
 */
export const snapshotApplyRecordPayloadSchema = z
  .strictObject({
    targetLaneId: laneIdSchema,
    resultCode: z.enum(["ok", "conflicted"]),
    conflictedPaths: z.array(repoRelativePathSchema).max(4096),
  })
  .refine(applyOutcomeAgrees, "a conflicted apply names the paths, an ok apply names none");

/**
 * What a caller supplies to say a conflict has been settled.
 *
 * Only the target lane: the person who resolved the files is the person who owns
 * the worktree they were resolved in, and naming it is what lets the server check
 * that without trusting the source lane. There is no result code and no path —
 * the resolution is a fact ("it is settled"), and the paths it named are already
 * the worktree's business, not the server's.
 */
export const snapshotResolvePayloadSchema = z.strictObject({
  targetLaneId: laneIdSchema,
});

/** What a caller must supply to send one snapshot to a configured remote. */
export const snapshotPushPayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  snapshotId: snapshotIdSchema,
  commit: gitCommitSchema,
  remote: gitRemoteNameSchema,
});

export const snapshotPushResultSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  snapshotId: snapshotIdSchema,
  ref: z.string().min(1).max(255),
  commit: gitCommitSchema,
  remote: gitRemoteNameSchema,
  resultCode: z.literal("ok"),
});

/** What a caller must supply to receive one snapshot from a configured remote. */
export const snapshotFetchPayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  snapshotId: snapshotIdSchema,
  remote: gitRemoteNameSchema,
});

export const snapshotFetchResultSchema = snapshotPushResultSchema;

export type GitCommit = z.infer<typeof gitCommitSchema>;
export type GitResultCode = z.infer<typeof gitResultCodeSchema>;
export type RecoveryJournalRecord = z.infer<typeof recoveryJournalRecordSchema>;
export type LaneWorktreeMetadata = z.infer<typeof laneWorktreeMetadataSchema>;
export type GitDiffPayload = z.infer<typeof gitDiffPayloadSchema>;
export type GitDiffResult = z.infer<typeof gitDiffResultSchema>;
export type WorktreeCreatePayload = z.infer<typeof worktreeCreatePayloadSchema>;
export type WorktreeCreateResult = z.infer<typeof worktreeCreateResultSchema>;
export type WorktreeListPayload = z.infer<typeof worktreeListPayloadSchema>;
export type LocalWorktree = z.infer<typeof localWorktreeSchema>;
export type WorktreeListResult = z.infer<typeof worktreeListResultSchema>;
export type WorktreeRemovePayload = z.infer<typeof worktreeRemovePayloadSchema>;
export type WorktreeRemoveResult = z.infer<typeof worktreeRemoveResultSchema>;
export type SnapshotCreatePayload = z.infer<typeof snapshotCreatePayloadSchema>;
export type SnapshotCreateResult = z.infer<typeof snapshotCreateResultSchema>;
export type SnapshotPublishPayload = z.infer<typeof snapshotPublishPayloadSchema>;
export type SnapshotApplyRecordPayload = z.infer<typeof snapshotApplyRecordPayloadSchema>;
export type SnapshotPushPayload = z.infer<typeof snapshotPushPayloadSchema>;
export type SnapshotPushResult = z.infer<typeof snapshotPushResultSchema>;
export type SnapshotFetchPayload = z.infer<typeof snapshotFetchPayloadSchema>;
export type SnapshotFetchResult = z.infer<typeof snapshotFetchResultSchema>;
export type ApplyPayload = z.infer<typeof applyPayloadSchema>;
export type ApplyResult = z.infer<typeof applyResultSchema>;
export type GitMergePreviewPayload = z.infer<typeof gitMergePreviewPayloadSchema>;
export type GitMergePreviewResult = z.infer<typeof gitMergePreviewResultSchema>;
export type LaneStatePayload = z.infer<typeof laneStatePayloadSchema>;
export type LaneStateResult = z.infer<typeof laneStateResultSchema>;
