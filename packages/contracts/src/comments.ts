import { z } from "zod";
import { eventIdSchema, planStepIdSchema, repoRelativePathSchema, uuidSchema } from "./ids.ts";
import { repositoryCommitSchema } from "./repository.ts";

/**
 * Comments, anchored to the things a person is actually looking at.
 *
 * WHAT AN ANCHOR IS, AND WHAT IT IS NOT
 *
 * An anchor is a RECORD of what was commented on, not a pointer that follows it.
 * A comment written against plan step version 3 stays a comment about version 3
 * when the step reaches version 4 — it does not silently re-target, and it does
 * not disappear. That is the whole reason the anchor carries a version at all:
 * without one, "this line is wrong" would appear to be about code nobody has
 * looked at yet.
 *
 * The three kinds are the three things a reviewer points at:
 *
 *   plan_step   a step, at the version it was when the comment was written
 *   activity    one durable event — immutable, so the anchor never goes stale
 *   path        a repository-relative path, at the commit it was seen at
 *
 * `anchorState` is DERIVED, never stored. A stored state would be wrong the
 * moment the thing it describes moved, and a comment is exactly the record that
 * must outlive that movement. The service computes it on read:
 *
 *   anchored    the target is there and still the version that was commented on
 *   outdated    the target moved on — a newer step version, a newer commit
 *   orphaned    the target is gone
 *
 * WHY THE ANCHOR HAS NO FOREIGN KEY
 *
 * Deliberately. `on delete cascade` would erase the comment along with the
 * thing it was about, and `on delete set null` would leave a comment claiming
 * to be about nothing. Both destroy the record the comment exists to be. So the
 * columns are plain ids, a missing target reads as `orphaned`, and the comment
 * survives the thing it described.
 */

export const commentIdSchema = uuidSchema.brand<"CommentId">();

export type CommentId = z.infer<typeof commentIdSchema>;

/** The closed set of things a comment can be about. A `switch` branches on it. */
export const commentAnchorKindSchema = z.enum(["plan_step", "activity", "path"]);

export type CommentAnchorKind = z.infer<typeof commentAnchorKindSchema>;

/**
 * Whether the thing a comment is about is still the thing that was commented on.
 *
 * `outdated` is not a failure: it is the honest answer for "this was written
 * about an earlier version", and it is what lets a reviewer read a comment
 * without believing it applies to the code in front of them.
 */
export const commentAnchorStateSchema = z.enum(["anchored", "outdated", "orphaned"]);

export type CommentAnchorState = z.infer<typeof commentAnchorStateSchema>;

/**
 * What a comment is attached to.
 *
 * `stepVersion` is required for a plan-step anchor rather than defaulted: a
 * client that omits it would be asserting "this applies to whatever the step
 * says now", which is the staleness the field exists to prevent.
 *
 * `commit` is required for a path anchor for the same reason, and it is the
 * workspace's confirmed head at the time of writing — so `outdated` is a
 * comparison of two recorded facts rather than a guess about a working tree this
 * service cannot see.
 */
export const commentAnchorSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("plan_step"),
    stepId: planStepIdSchema,
    stepVersion: z.number().int().positive(),
  }),
  z.strictObject({
    kind: z.literal("activity"),
    eventId: eventIdSchema,
  }),
  z.strictObject({
    kind: z.literal("path"),
    path: repoRelativePathSchema,
    commit: repositoryCommitSchema,
  }),
]);

export type CommentAnchor = z.infer<typeof commentAnchorSchema>;

/** How much text one comment may carry. A comment is a remark, not a document. */
export const COMMENT_MAX_BODY = 4_000;

/**
 * Whether a string carries a control character a comment may not.
 *
 * `hasControlCharacter` in `ids.ts` refuses EVERY character below 0x20, which is
 * right for a path and wrong for a comment: a comment legitimately spans lines,
 * and a review remark with no newline in it is a review remark nobody writes.
 * Tab and newline are allowed; every other control character — an escape, a NUL,
 * a carriage return that would split a line on one client and not another — is
 * not.
 */
const hasForbiddenControl = (value: string): boolean =>
  [...value].some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 0x20 && character !== "\n" && character !== "\t";
  });

/**
 * A comment's text.
 *
 * Trimmed before length is measured, so a body of spaces is empty rather than
 * four thousand characters long, and stored trimmed so two comments that differ
 * only in trailing whitespace are the same comment.
 */
export const commentBodySchema = z
  .string()
  .max(COMMENT_MAX_BODY)
  .transform((value) => value.trim())
  .refine((value) => value.length >= 1, "a comment must say something")
  .refine((value) => value.length <= COMMENT_MAX_BODY, "a comment is too long")
  .refine((value) => !hasForbiddenControl(value), "a comment may not carry control characters");

/**
 * No `commentSchema` here, on purpose.
 *
 * The record shape a client reads is assembled in `apps/api/src/server.ts` from
 * a stored comment plus its derived state, the way every other DTO in this
 * codebase is. A schema for it here would be a second definition of one shape,
 * used by nothing — and the first thing to drift when the DTO gains a field.
 * What this module owns is the part two layers must agree on: what an anchor
 * is, and how much text a comment may carry.
 */
