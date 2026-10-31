import type {
  EventId,
  NotificationId,
  NotificationKind,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import type { Pool, PoolClient } from "pg";
import type { NotificationPort, StoredNotification } from "../ports.ts";
import { asUser } from "./postgres-context.ts";

/**
 * `NotificationPort` against migration 0018.
 *
 * WHICH CONTEXT, AND WHY IT IS NOT THE SAME ONE EVERYWHERE
 *
 * `withSetting` applies exactly one setting per transaction, and 0018's three
 * policies read two different ones:
 *
 * - the insert policy reads `codehaven.workspace_id`;
 * - the select and update policies read `codehaven.user_id`.
 *
 * So the reads and the acknowledgement run under `asUser` — the recipient
 * predicate is the whole policy — and the insert is the one statement that
 * needs both, for a reason that is easy to miss:
 *
 * `insert … on conflict do nothing` fails without the recipient, and the
 * mechanism is not the arbiter finding a row: measured under
 * `codehaven.workspace_id` alone, the statement is refused with 42501 ("new row
 * violates row-level security policy") even when no conflicting row exists and
 * it is the first statement run — the insert's own WITH CHECK passing does not
 * save it. The `ON CONFLICT` clause makes PostgreSQL project the row being
 * inserted through the SELECT policy, exactly as `RETURNING` does. That makes
 * `asConsumer` below required for every `append`, not only the duplicate path:
 * dropping its second `set_config` on the grounds that the insert is
 * tenant-scoped turns every delivery into a 42501.
 *
 * Using `inWorkspace` for a read would leave `codehaven.user_id` unset, the
 * policy would match nothing, and the list would come back empty **silently**.
 * That is worth naming because the negative tests would still pass: "an editor
 * sees nothing" is satisfied by a query that sees nothing for anybody, and only
 * the positive case — the owner seeing their own row — would go red.
 *
 * The read statements therefore carry `workspace_id = $1` as well. The select
 * policy does not need it — it is the recipient predicate — but the caller names
 * a workspace and must get a row from that workspace or none: a lookup that
 * ignored it would let a recipient acknowledge their own row through another
 * tenant's URL, which authorization (membership in the named workspace) has
 * already approved.
 *
 * WHY THE INSERT IS `on conflict do nothing`
 *
 * `(recipient_id, event_id)` is unique, and a consumer that crashes between
 * writing the row and marking the queue row delivered will run the same append
 * again. `on conflict do nothing` turns that retry into zero rows, which is
 * reported as `"duplicate"` — so the caller can tell "I wrote it" from "it was
 * already there" without an exception path, and without a pre-read that two
 * concurrent drains could both pass.
 */
type NotificationRow = {
  readonly id: string;
  readonly workspace_id: string;
  readonly recipient_id: string;
  readonly kind: NotificationKind;
  readonly event_id: string;
  readonly subject_id: string;
  readonly created_at: Date;
  readonly read_at: Date | null;
};

const COLUMNS = `id, workspace_id, recipient_id, kind, event_id, subject_id, created_at, read_at`;

const toStored = (row: NotificationRow): StoredNotification => ({
  notificationId: row.id as NotificationId,
  workspaceId: row.workspace_id as WorkspaceId,
  recipientId: row.recipient_id as UserId,
  kind: row.kind,
  eventId: row.event_id as EventId,
  subjectId: row.subject_id,
  createdAt: row.created_at.toISOString(),
  // `undefined`, not `null`: the port's optional field and the wire's nullable
  // one are two spellings, and the route is where the conversion belongs.
  ...(row.read_at === null ? {} : { readAt: row.read_at.toISOString() }),
});

/**
 * Run one statement with BOTH context settings applied, in one transaction.
 *
 * `withSetting` applies one, and that is right for every other statement in this
 * adapter. It is not right for `append`: the `on conflict` clause makes
 * PostgreSQL project the inserted row through the recipient SELECT policy, so
 * the statement needs both settings whatever the data looks like (see the file
 * header for the measurement).
 *
 * Both values are already in the input, and the second one is as narrow as it
 * can be: it is the person the row is addressed to, so the lookup can only see
 * rows for that person — which is exactly the set the unique key compares
 * against. A wider setting would be a wider read for no benefit.
 */
const asConsumer = async <T>(
  pool: Pool,
  scope: { readonly workspaceId: WorkspaceId; readonly recipientId: UserId },
  run: (client: PoolClient) => Promise<T>,
): Promise<T> => {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('codehaven.workspace_id', $1, true)", [
      scope.workspaceId,
    ]);
    await client.query("select set_config('codehaven.user_id', $1, true)", [scope.recipientId]);
    const result = await run(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
};

export const createPostgresNotificationPort = (pool: Pool): NotificationPort => ({
  append: (input) =>
    asConsumer(pool, input, async (client) => {
      const appended = await client.query(
        `insert into notifications
           (id, workspace_id, recipient_id, kind, event_id, subject_id, created_at)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (recipient_id, event_id) do nothing`,
        [
          input.notificationId,
          input.workspaceId,
          input.recipientId,
          input.kind,
          input.eventId,
          input.subjectId,
          input.createdAt,
        ],
      );
      return appended.rowCount === 1 ? "written" : "duplicate";
    }),

  listForRecipient: (workspaceId, recipientId, limit) =>
    asUser(pool, recipientId, async (client) => {
      const result = await client.query<NotificationRow>(
        `select ${COLUMNS} from notifications
          where workspace_id = $1 and recipient_id = $2
          order by created_at desc, id desc
          limit $3`,
        [workspaceId, recipientId, limit],
      );
      return result.rows.map(toStored);
    }),

  findForRecipient: (workspaceId, recipientId, notificationId) =>
    asUser(pool, recipientId, async (client) => {
      const result = await client.query<NotificationRow>(
        `select ${COLUMNS} from notifications
          where workspace_id = $1 and recipient_id = $2 and id = $3`,
        [workspaceId, recipientId, notificationId],
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStored(row);
    }),

  markRead: (workspaceId, recipientId, notificationId, at) =>
    asUser(pool, recipientId, async (client) => {
      // `coalesce` keeps the first acknowledgement: a second read is a no-op
      // rather than a timestamp that moves every time the list is refreshed.
      const updated = await client.query<{ id: string }>(
        `update notifications
            set read_at = coalesce(read_at, $4)
          where workspace_id = $1 and recipient_id = $2 and id = $3
          returning id`,
        [workspaceId, recipientId, notificationId, at],
      );
      return updated.rowCount === 1;
    }),
});
