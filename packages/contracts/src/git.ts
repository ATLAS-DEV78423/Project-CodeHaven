import { z } from "zod";
import { laneIdSchema, repoRelativePathSchema, sessionIdSchema, workspaceIdSchema } from "./ids.ts";

/** A Git object id accepted by the local bridge. This repository uses SHA-1 refs. */
export const gitCommitSchema = z.string().regex(/^[0-9a-f]{40}$/, "must be a lowercase Git commit");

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

export const recoveryJournalOperationSchema = z.enum(["create", "remove"]);
export const recoveryJournalStageSchema = z.enum([
  "preflight",
  "worktree_add",
  "worktree_remove",
  "verify",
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

export const recoveryJournalRecordSchema = z.strictObject({
  journalId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  operation: recoveryJournalOperationSchema,
  stage: recoveryJournalStageSchema,
  branch: managedBranchSchema,
  baseCommit: gitCommitSchema,
  localPath: localPathSchema,
  resultCode: gitResultCodeSchema,
  recordedAt: z.string().datetime({ offset: true }),
});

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

export const worktreeCreatePayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  label: worktreeLabelSchema,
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
