import type { SessionId, UserId, WorkspaceId } from "@codehaven/contracts";
import type { Pool } from "pg";
import type { PresencePort, StoredPresence } from "../ports.ts";
import { inWorkspace } from "./postgres-context.ts";

/**
 * `PresencePort` against migration 0012's `presence` table.
 *
 * TWO UPSERTS, NOT ONE, AND THE REASON IS THE NULLABLE SESSION
 *
 * The table carries two partial unique indexes — one for a session-scoped lease,
 * one for a workspace-wide lease — because Postgres treats NULLs as distinct in a
 * unique constraint. An `on conflict` clause has to name the index it expects, so
 * a lease with a session and a lease without one are two statements. The
 * alternative was a `coalesce(session_id, '00000000-…')` sentinel, which would
 * put a fake session id in a column that has a foreign key.
 *
 * EXPIRY IS A PREDICATE
 *
 * `list` filters `expires_at > $at`, where `at` is the reader's clock, passed in.
 * Nothing deletes, and nothing has to run for a stale lease to stop being
 * presence. A row left behind by a crashed process is not a ghost member: it is
 * a row the predicate stops matching, which is the difference between "the data
 * expired" and "a job noticed".
 *
 * There is no `delete` on this port on purpose. Ending somebody else's presence
 * is not an operation the product has, and a lease that needs to end has a
 * shorter TTL.
 */

type PresenceRow = {
  readonly workspace_id: string;
  readonly session_id: string | null;
  readonly user_id: string;
  readonly path: string | null;
  readonly seen_at: Date;
  readonly expires_at: Date;
};

const PRESENCE_COLUMNS = `workspace_id, session_id, user_id, path, seen_at, expires_at`;

const toStoredPresence = (row: PresenceRow): StoredPresence => ({
  workspaceId: row.workspace_id as WorkspaceId,
  userId: row.user_id as UserId,
  ...(row.session_id === null ? {} : { sessionId: row.session_id as SessionId }),
  ...(row.path === null ? {} : { path: row.path }),
  seenAt: row.seen_at.toISOString(),
  expiresAt: row.expires_at.toISOString(),
});

export const createPostgresPresencePort = (options: {
  readonly pool: Pool;
  /** The lease row's id — the one id the port's types do not carry. */
  readonly nextId: () => string;
}): PresencePort => {
  const { pool, nextId } = options;

  return {
    touch: async (lease) => {
      // The conflict target differs by whether the lease is session-scoped, so
      // the statement does too. Both are one round trip; neither reads first.
      const sessionId = lease.sessionId ?? null;
      const result = await inWorkspace(pool, lease.workspaceId, (client) =>
        sessionId === null
          ? client.query<PresenceRow>(
              `insert into presence (id, workspace_id, session_id, user_id, path, seen_at, expires_at)
values ($1, $2, null, $3, $4, $5, $6)
on conflict (workspace_id, user_id) where session_id is null
do update set path = excluded.path,
              seen_at = excluded.seen_at,
              expires_at = excluded.expires_at
returning ${PRESENCE_COLUMNS}`,
              [
                nextId(),
                lease.workspaceId,
                lease.userId,
                lease.path ?? null,
                lease.seenAt,
                lease.expiresAt,
              ],
            )
          : client.query<PresenceRow>(
              `insert into presence (id, workspace_id, session_id, user_id, path, seen_at, expires_at)
values ($1, $2, $3, $4, $5, $6, $7)
on conflict (workspace_id, user_id, session_id) where session_id is not null
do update set path = excluded.path,
              seen_at = excluded.seen_at,
              expires_at = excluded.expires_at
returning ${PRESENCE_COLUMNS}`,
              [
                nextId(),
                lease.workspaceId,
                sessionId,
                lease.userId,
                lease.path ?? null,
                lease.seenAt,
                lease.expiresAt,
              ],
            ),
      );
      const row = result.rows[0];
      if (row === undefined) {
        // Unreachable: an upsert with `returning` always returns its row.
        throw new Error("presence touch returned no row");
      }
      return toStoredPresence(row);
    },

    list: async (workspaceId, listOptions) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<PresenceRow>(
          `select ${PRESENCE_COLUMNS}
   from presence
  where workspace_id = $1
    and expires_at > $2
    and ($3::uuid is null or session_id = $3::uuid)
  order by seen_at desc, user_id
  limit $4`,
          [workspaceId, listOptions.at, listOptions.sessionId ?? null, listOptions.limit],
        ),
      );
      return result.rows.map(toStoredPresence);
    },
  };
};
