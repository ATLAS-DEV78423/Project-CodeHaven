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

export const workspaceRoleSchema = z.enum(["owner", "editor", "commenter", "viewer"]);

export const sessionLifecycleSchema = z.enum([
  "draft",
  "active",
  "review",
  "completed",
  "archived",
]);

export const isoTimestampSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/);

export const indexHitSchema = z.strictObject({
  id: z.string().min(1).max(128),
  path: repoRelativePathSchema,
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  reason: z.enum(["exact_path", "name_match", "fts", "symbol", "recent_session"]),
  excerpt: z.string().max(2000),
});

export const contextManifestSchema = z.strictObject({
  entries: z
    .array(
      z.strictObject({
        path: repoRelativePathSchema,
        startLine: z.number().int().positive(),
        endLine: z.number().int().positive(),
        contentHash: z.string().regex(/^[0-9a-f]{64}$/),
        category: z.enum(["prompt", "instruction", "memory", "index_hit", "plan"]),
        reason: z.string().min(1).max(200),
        memoryIds: z.array(z.string().min(1).max(64)).max(50),
      }),
    )
    .max(500),
  approxBytes: z.number().int().nonnegative(),
});

export const snapshotMetadataSchema = z.strictObject({
  snapshotId: snapshotIdSchema,
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  baseCommit: z.string().regex(/^[0-9a-f]{40}$/),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  tree: z.string().regex(/^[0-9a-f]{40}$/),
  ref: z.string().min(1).max(255),
  authorId: userIdSchema,
  deviceId: deviceIdSchema,
  idempotencyKey: z.string().min(1).max(128),
  createdAt: isoTimestampSchema,
  state: z.enum(["local", "published", "reviewed", "applied", "merged", "conflicted"]),
});

export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;
export type SessionLifecycle = z.infer<typeof sessionLifecycleSchema>;
export type IndexHit = z.infer<typeof indexHitSchema>;
export type ContextManifest = z.infer<typeof contextManifestSchema>;
export type SnapshotMetadata = z.infer<typeof snapshotMetadataSchema>;
