import type {
  CommentAnchor,
  CommentAnchorKind,
  CommentId,
  EventId,
  PlanStepId,
  SessionId,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import type { Pool } from "pg";
import type { CommentPort, StoredComment } from "../ports.ts";
import { inWorkspace } from "./postgres-context.ts";

/**
 * `CommentPort` against migration 0011's `comments` table.
 *
 * THE ANCHOR IS STORED AS COLUMNS AND READ BACK AS A UNION
 *
 * The table carries five anchor columns and a per-kind check that exactly one
 * shape is filled. Reading is therefore a `switch` on `anchor_kind`, and the
 * `default` throws: the check makes an unknown kind impossible, so reaching it
 * means the migration and this file have drifted apart, and a 500 is the honest
 * answer to that — a cast would produce a comment about nothing.
 *
 * `resolve` uses `coalesce` on both columns, which is what makes a second
 * resolution a no-op that still returns the row: who settled a remark, and when,
 * is a fact, and a retry does not re-date it.
 *
 * There is no DELETE. A comment is retired by resolving it — the same reasoning
 * migration 0011 records for keeping the anchor columns free of foreign keys,
 * and the same reasoning that keeps `plan_steps` undeletable.
 */

type CommentRow = {
  readonly id: string;
  readonly workspace_id: string;
  readonly session_id: string;
  readonly anchor_kind: CommentAnchorKind;
  readonly anchor_step_id: string | null;
  readonly anchor_step_version: number | null;
  readonly anchor_event_id: string | null;
  readonly anchor_path: string | null;
  readonly anchor_commit: string | null;
  readonly body: string;
  readonly created_by: string;
  readonly created_at: Date;
  readonly resolved_at: Date | null;
  readonly resolved_by: string | null;
};

const COMMENT_COLUMNS = `id, workspace_id, session_id, anchor_kind, anchor_step_id, anchor_step_version,
       anchor_event_id, anchor_path, anchor_commit, body, created_by, created_at,
       resolved_at, resolved_by`;

const anchorOf = (row: CommentRow): CommentAnchor => {
  switch (row.anchor_kind) {
    case "plan_step":
      return {
        kind: "plan_step",
        stepId: row.anchor_step_id as PlanStepId,
        stepVersion: row.anchor_step_version ?? 0,
      };
    case "activity":
      return { kind: "activity", eventId: row.anchor_event_id as EventId };
    case "path":
      // `commit` is a plain validated string in the contract (a 40-hex object
      // id), not a branded type, so the column maps straight across.
      return { kind: "path", path: row.anchor_path ?? "", commit: row.anchor_commit ?? "" };
    default: {
      // Unreachable: `anchor_kind` is checked in the table. Reaching it means
      // the migration and this file disagree, and a cast would hide that.
      const unreachable: never = row.anchor_kind;
      throw new Error(`unknown comment anchor kind: ${String(unreachable)}`);
    }
  }
};

const toStoredComment = (row: CommentRow): StoredComment => ({
  commentId: row.id as CommentId,
  workspaceId: row.workspace_id as WorkspaceId,
  sessionId: row.session_id as SessionId,
  anchor: anchorOf(row),
  body: row.body,
  createdBy: row.created_by as UserId,
  createdAt: row.created_at.toISOString(),
  ...(row.resolved_at === null ? {} : { resolvedAt: row.resolved_at.toISOString() }),
  ...(row.resolved_by === null ? {} : { resolvedBy: row.resolved_by as UserId }),
});

/** The five anchor columns, in the order every statement binds them. */
const anchorValues = (anchor: CommentAnchor): readonly (string | number | null)[] => {
  switch (anchor.kind) {
    case "plan_step":
      return [anchor.stepId, anchor.stepVersion, null, null, null];
    case "activity":
      return [null, null, anchor.eventId, null, null];
    case "path":
      return [null, null, null, anchor.path, anchor.commit];
  }
};

export const createPostgresCommentPort = (options: { readonly pool: Pool }): CommentPort => {
  const { pool } = options;

  return {
    create: async (comment) => {
      const [stepId, stepVersion, eventId, path, commit] = anchorValues(comment.anchor);
      const result = await inWorkspace(pool, comment.workspaceId, (client) =>
        client.query<{ id: string }>(
          `insert into comments (id, workspace_id, session_id, anchor_kind,
                      anchor_step_id, anchor_step_version, anchor_event_id,
                      anchor_path, anchor_commit, body, created_by, created_at)
values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
on conflict (id) do nothing
returning id`,
          [
            comment.commentId,
            comment.workspaceId,
            comment.sessionId,
            comment.anchor.kind,
            stepId,
            stepVersion,
            eventId,
            path,
            commit,
            comment.body,
            comment.createdBy,
            comment.createdAt,
          ],
        ),
      );
      return result.rowCount === 1;
    },

    find: async (workspaceId, commentId) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<CommentRow>(
          `select ${COMMENT_COLUMNS} from comments where workspace_id = $1 and id = $2`,
          [workspaceId, commentId],
        ),
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredComment(row);
    },

    list: async (workspaceId, sessionId, filter) => {
      // The two filters are one statement rather than a branch per combination:
      // `$3 is null` is "no step filter", and `$4` is "include resolved". A
      // separate statement per combination would be four copies of one query.
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<CommentRow>(
          `select ${COMMENT_COLUMNS}
   from comments
  where workspace_id = $1 and session_id = $2
    and ($3::uuid is null or anchor_step_id = $3::uuid)
    and ($4::boolean or resolved_at is null)
  order by created_at, id`,
          [workspaceId, sessionId, filter?.stepId ?? null, filter?.includeResolved === true],
        ),
      );
      return result.rows.map(toStoredComment);
    },

    resolve: async (workspaceId, commentId, at, by) => {
      // `coalesce` on both columns keeps the first resolution and makes the
      // statement idempotent; the row comes back either way, so a retry is a
      // success rather than a conflict.
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<CommentRow>(
          `update comments
   set resolved_at = coalesce(resolved_at, $3),
       resolved_by = coalesce(resolved_by, $4)
 where workspace_id = $1 and id = $2
 returning ${COMMENT_COLUMNS}`,
          [workspaceId, commentId, at, by],
        ),
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredComment(row);
    },
  };
};
