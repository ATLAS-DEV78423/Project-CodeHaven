import type { EventId, LaneId, SessionId, UserId, WorkspaceId } from "@codehaven/contracts";
import type { Pool } from "pg";
import type { MessagePort, MessageScope, StoredMessage } from "../ports.ts";
import { inWorkspace } from "./postgres-context.ts";

/**
 * `MessagePort` against migration 0019.
 *
 * WHY EVERY STATEMENT NAMES THE WORKSPACE
 *
 * The table's policies are the tenant predicate, so a statement outside the
 * workspace context matches no rows and no writes. That is the fail-closed
 * behaviour the rest of this package relies on, and it is also why a read
 * carries `workspace_id = $1` in the predicate as well as in the context: the
 * context is what the policy checks, and the predicate is what the CALLER
 * asked for, and the two must be the same workspace.
 *
 * WHY THE INSERT IS `on conflict do nothing`
 *
 * `(workspace_id, idempotency_key)` is unique, and a sender that retries after
 * a timeout must not produce a second copy of the same sentence in somebody's
 * inbox. `on conflict do nothing` turns that retry into zero rows, which is
 * reported as `"duplicate"` — so the caller can tell "I wrote it" from "it was
 * already there" without an exception path, and without a pre-read that two
 * concurrent sends could both pass.
 *
 * The unique constraint is the arbiter, not this statement: the alternative
 * (read the key, then insert) is a race in every caller, and the loser would
 * write a second row.
 *
 * WHY THE MOVES ARE GUARDED BY THE STATUS THEY MOVE FROM
 *
 * `markDelivered` updates only a `pending` row and `markConsumed` only a
 * `delivered` one. The guard is in the statement rather than in a check the
 * caller made first, because a status moves forward only and a check-then-write
 * is a race: two readers could both see `pending` and both write. The answer
 * is the row the update returned, and `undefined` when nothing moved — which
 * the service reads as "already there" or "never delivered", depending on what
 * it finds when it looks again.
 */
type MessageRow = {
  readonly id: string;
  readonly workspace_id: string;
  readonly session_id: string;
  readonly from_lane_id: string | null;
  readonly from_user_id: string | null;
  readonly to_kind: string;
  readonly to_lane_id: string | null;
  readonly to_session_id: string | null;
  readonly body: string;
  readonly status: string;
  readonly created_at: Date;
  readonly expires_at: Date;
  readonly delivered_at: Date | null;
  readonly consumed_at: Date | null;
  readonly idempotency_key: string;
};

// These are migration 0019's columns, spelled once. A second spelling of a
// column name is the same second implementation the rest of the repository
// refuses: the live database found this list out of step with the migration
// when every route answered 500.
const COLUMNS = `id, workspace_id, session_id, from_lane_id, from_user_id,
       to_kind, to_lane_id, to_session_id, body, status,
       created_at, expires_at, delivered_at, consumed_at, idempotency_key`;

/**
 * One row, as the port speaks it.
 *
 * The recipient is named by `to_kind` and the one id column that kind allows.
 * The sender has no kind column in 0019: `from_lane_id` and `from_user_id` are
 * the two spellings, and a lane that spoke has the first set. A lane deleted
 * after its message was written sets that column back to null; no route in this
 * increment deletes a lane, and the residual is recorded in the I7 evidence
 * bundle rather than papered over with a fabricated sender id.
 */
const toStored = (row: MessageRow): StoredMessage => ({
  messageId: row.id as EventId,
  workspaceId: row.workspace_id as WorkspaceId,
  sessionId: row.session_id as SessionId,
  from:
    row.from_lane_id !== null
      ? { kind: "lane", laneId: row.from_lane_id as LaneId }
      : { kind: "human", userId: row.from_user_id as UserId },
  to:
    row.to_kind === "lane"
      ? { kind: "lane", laneId: row.to_lane_id as LaneId }
      : row.to_kind === "session"
        ? { kind: "session", sessionId: row.to_session_id as SessionId }
        : { kind: "human" },
  body: row.body,
  status: row.status as StoredMessage["status"],
  createdAt: row.created_at.toISOString(),
  expiresAt: row.expires_at.toISOString(),
  idempotencyKey: row.idempotency_key,
  // `undefined`, not `null`: the port's optional field and the wire's nullable
  // one are two spellings, and the route is where the conversion belongs.
  ...(row.delivered_at === null ? {} : { deliveredAt: row.delivered_at.toISOString() }),
  ...(row.consumed_at === null ? {} : { consumedAt: row.consumed_at.toISOString() }),
});

export const createPostgresMessagePort = (pool: Pool): MessagePort => ({
  append: (message) =>
    inWorkspace(pool, message.workspaceId, async (client) => {
      const appended = await client.query(
        `insert into agent_messages
           (id, workspace_id, session_id, from_lane_id, from_user_id,
            to_kind, to_lane_id, to_session_id, body, status,
            created_at, expires_at, delivered_at, consumed_at, idempotency_key)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         on conflict (workspace_id, idempotency_key) do nothing`,
        [
          message.messageId,
          message.workspaceId,
          message.sessionId,
          message.from.kind === "lane" ? message.from.laneId : null,
          message.from.kind === "human" ? message.from.userId : null,
          message.to.kind,
          message.to.kind === "lane" ? message.to.laneId : null,
          message.to.kind === "session" ? message.to.sessionId : null,
          message.body,
          message.status,
          message.createdAt,
          message.expiresAt,
          message.deliveredAt ?? null,
          message.consumedAt ?? null,
          message.idempotencyKey,
        ],
      );
      return appended.rowCount === 1 ? "written" : "duplicate";
    }),

  find: (workspaceId, messageId) =>
    inWorkspace(pool, workspaceId, async (client) => {
      const result = await client.query<MessageRow>(
        `select ${COLUMNS} from agent_messages where workspace_id = $1 and id = $2`,
        [workspaceId, messageId],
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStored(row);
    }),

  findByIdempotencyKey: (workspaceId, idempotencyKey) =>
    inWorkspace(pool, workspaceId, async (client) => {
      const result = await client.query<MessageRow>(
        `select ${COLUMNS} from agent_messages
          where workspace_id = $1 and idempotency_key = $2`,
        [workspaceId, idempotencyKey],
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStored(row);
    }),

  list: (scope: MessageScope) =>
    inWorkspace(pool, scope.workspaceId, async (client) => {
      const result = await client.query<MessageRow>(
        `select ${COLUMNS} from agent_messages
          where workspace_id = $1
            and ($2::uuid is null or session_id = $2::uuid)
            and ($3::uuid is null or to_lane_id = $3::uuid or from_lane_id = $3::uuid)
            and ($4::uuid is null or to_lane_id = $4::uuid)
          order by created_at desc, id desc
          limit $5`,
        [
          scope.workspaceId,
          scope.sessionId ?? null,
          scope.laneId ?? null,
          scope.addressedLaneId ?? null,
          scope.limit,
        ],
      );
      return result.rows.map(toStored);
    }),

  markDelivered: (workspaceId, messageId, at) =>
    inWorkspace(pool, workspaceId, async (client) => {
      const updated = await client.query<MessageRow>(
        `update agent_messages
            set status = 'delivered', delivered_at = $3
          where workspace_id = $1 and id = $2 and status = 'pending'
          returning ${COLUMNS}`,
        [workspaceId, messageId, at],
      );
      const row = updated.rows[0];
      return row === undefined ? undefined : toStored(row);
    }),

  markConsumed: (workspaceId, messageId, at) =>
    inWorkspace(pool, workspaceId, async (client) => {
      const updated = await client.query<MessageRow>(
        `update agent_messages
            set status = 'consumed', consumed_at = $3
          where workspace_id = $1 and id = $2 and status = 'delivered'
          returning ${COLUMNS}`,
        [workspaceId, messageId, at],
      );
      const row = updated.rows[0];
      return row === undefined ? undefined : toStored(row);
    }),

  expireDue: (workspaceId, at) =>
    inWorkspace(pool, workspaceId, async (client) => {
      // The correction, not a reaper. A row nobody read is still evidence that
      // somebody said it, so it is marked rather than deleted — and the marking
      // happens in the same read that reports it.
      const expired = await client.query(
        `update agent_messages
            set status = 'expired'
          where workspace_id = $1 and status = 'pending' and expires_at <= $2`,
        [workspaceId, at],
      );
      return expired.rowCount ?? 0;
    }),
});
