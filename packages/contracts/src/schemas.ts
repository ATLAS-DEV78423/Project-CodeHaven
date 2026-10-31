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

/**
 * True when the timestamp is an instant `Date` can represent.
 *
 * The timestamp regex accepts the shape, not the calendar: `2026-13-45T99:99:99Z`
 * is not a time at all, and `2026-02-30T10:00:00Z` silently rolls over to
 * March. A rolled-over instant is caught by comparing the date part of the
 * value with the date part of the instant it parses to.
 */
const isRealInstant = (value: string): boolean => {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return false;
  }
  // `parsed` is the instant `new Date(value)` carries, so the date part of the
  // value must match the date part of that instant.
  return new Date(parsed).toISOString().slice(0, 10) === value.slice(0, 10);
};

export const isoTimestampSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/)
  .refine(isRealInstant, "must be a real instant");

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
  /**
   * The evidence each transition leaves behind.
   *
   * All three are null until the transition that sets them, and they are
   * required-nullable rather than optional on purpose: the server always knows
   * the answer, so an adapter that forgets one is a compile error rather than a
   * row that silently reads as "no reviewer". `0016_snapshots.sql` is the
   * authority on which states may carry which: `published` carries none,
   * `applied`/`conflicted`/`merged` carry all of them, and `reviewed_by` can
   * still be null on a reviewed row because a deleted user sets it to null —
   * the `state` is the fact, the id is the attribution.
   */
  reviewedBy: userIdSchema.nullable(),
  appliedLaneId: laneIdSchema.nullable(),
  appliedResult: z.enum(["ok", "conflicted"]).nullable(),
  /**
   * When the person settled the conflict this snapshot left in the target lane.
   *
   * Null on every row that never conflicted, and null on a conflicted row until
   * someone says it is settled. A resolution is a record, not a state: `merged`
   * already means a *clean* apply in `0016`, and the state answers "what can be
   * done next" — after a resolution the answer is "nothing", which `conflicted`
   * already says. This field answers the different question "was it settled, and
   * when", so the surface can stop asking a person to resolve what they resolved.
   */
  resolvedAt: isoTimestampSchema.nullable(),
});

export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;
export type SessionLifecycle = z.infer<typeof sessionLifecycleSchema>;
export type IndexHit = z.infer<typeof indexHitSchema>;
export type ContextManifest = z.infer<typeof contextManifestSchema>;
export type SnapshotMetadata = z.infer<typeof snapshotMetadataSchema>;
