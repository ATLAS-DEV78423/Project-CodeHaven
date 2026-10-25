import type { CommentId, WorkspaceId } from "@codehaven/contracts";
import type { CommentPort, StoredComment } from "../ports.ts";

/**
 * The in-memory reference implementation of `CommentPort`.
 *
 * Same role as the other memory adapters: the executable statement of the port
 * contract, which the service tests import instead of re-declaring a store.
 *
 * Two behaviours a Postgres adapter must match exactly:
 *
 * - `resolve` keeps the FIRST resolution. Who settled a remark, and when, is a
 *   fact; a second click is a no-op that returns the same row rather than
 *   re-dating it.
 * - `list` hides resolved comments unless asked, and filters by plan step when
 *   given one. It does not filter by anything else — a comment is scoped to its
 *   session, and the session is a parameter rather than a filter.
 */
export type MemoryCommentPort = CommentPort & {
  readonly comments: Map<string, StoredComment>;
};

export const createMemoryCommentPort = (): MemoryCommentPort => {
  const comments = new Map<string, StoredComment>();

  return {
    comments,

    create: async (comment) => {
      if (comments.has(comment.commentId)) {
        return false;
      }
      comments.set(comment.commentId, comment);
      return true;
    },

    find: async (workspaceId: WorkspaceId, commentId: CommentId) => {
      const comment = comments.get(commentId);
      // The workspace id is not a convenience filter: a comment in another
      // workspace is not visible, which is what the row-level policy enforces.
      return comment?.workspaceId === workspaceId ? comment : undefined;
    },

    list: async (workspaceId, sessionId, filter) => {
      const stepId = filter?.stepId;
      const includeResolved = filter?.includeResolved === true;
      return [...comments.values()]
        .filter((comment) => {
          if (comment.workspaceId !== workspaceId || comment.sessionId !== sessionId) {
            return false;
          }
          if (!includeResolved && comment.resolvedAt !== undefined) {
            return false;
          }
          if (stepId !== undefined) {
            return comment.anchor.kind === "plan_step" && comment.anchor.stepId === stepId;
          }
          return true;
        })
        .sort((left, right) =>
          left.createdAt === right.createdAt
            ? left.commentId.localeCompare(right.commentId)
            : left.createdAt.localeCompare(right.createdAt),
        );
    },

    resolve: async (workspaceId, commentId, at, by) => {
      const comment = comments.get(commentId);
      if (comment?.workspaceId !== workspaceId) {
        return undefined;
      }
      if (comment.resolvedAt !== undefined) {
        // Idempotent: the first resolution stands.
        return comment;
      }
      const resolved: StoredComment = { ...comment, resolvedAt: at, resolvedBy: by };
      comments.set(commentId, resolved);
      return resolved;
    },
  };
};
