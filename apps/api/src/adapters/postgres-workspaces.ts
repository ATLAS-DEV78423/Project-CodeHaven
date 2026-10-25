import type { UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import type { Pool } from "pg";
import type { StoredWorkspace, WorkspacePort, WorkspaceSummary } from "../ports.ts";
import { asUser } from "./postgres-context.ts";

/**
 * `WorkspacePort` against Postgres.
 *
 * Two of the three methods need no row-level security context, because
 * `workspaces` deliberately carries no policy: a policy on it would have to ask
 * `memberships` whether the caller belongs, and asking a policed table from a
 * policy raises "infinite recursion detected in policy". The authorization for
 * a single workspace is the API's, exactly as 0005 records.
 *
 * `listWorkspacesForUser` is the exception, and it is the reason migration 0007
 * exists: it is a join across every workspace the caller belongs to, so no
 * single `codehaven.workspace_id` can serve it. It runs under
 * `codehaven.user_id`, where 0007's self-read policy makes the caller's own
 * membership rows visible and nothing else.
 */

type WorkspaceRow = {
  readonly id: string;
  readonly name: string;
  readonly owner_user_id: string;
  readonly archived_at: Date | null;
};

type SummaryRow = {
  readonly id: string;
  readonly name: string;
  readonly role: WorkspaceRole;
};

const SELECT_WORKSPACE = `select id, name, owner_user_id, archived_at from workspaces`;

const toStoredWorkspace = (row: WorkspaceRow): StoredWorkspace => ({
  workspaceId: row.id as WorkspaceId,
  name: row.name,
  ownerUserId: row.owner_user_id as UserId,
  ...(row.archived_at === null ? {} : { archivedAt: row.archived_at.toISOString() }),
});

export const createPostgresWorkspacePort = (options: { readonly pool: Pool }): WorkspacePort => {
  const { pool } = options;

  return {
    createWorkspace: async (workspace) => {
      // The caller supplies a fresh uuid, so a collision is not a case this
      // answers — a duplicate id raises rather than silently rewriting a
      // workspace somebody else already owns.
      await pool.query(
        `insert into workspaces (id, name, owner_user_id, archived_at) values ($1, $2, $3, $4)`,
        [
          workspace.workspaceId,
          workspace.name,
          workspace.ownerUserId,
          workspace.archivedAt ?? null,
        ],
      );
    },

    findWorkspace: async (workspaceId) => {
      const result = await pool.query<WorkspaceRow>(`${SELECT_WORKSPACE} where id = $1`, [
        workspaceId,
      ]);
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredWorkspace(row);
    },

    listWorkspacesForUser: async (userId) => {
      // A removed membership is not a workspace the user is in: the join is
      // the whole answer, and `removed_at is null` is what takes the workspace
      // out of the switcher the moment the membership dies.
      //
      // `order by w.id` is the same deterministic order the in-memory adapter
      // sorts into, so a client and a test see one list.
      const result = await asUser(pool, userId, (client) =>
        client.query<SummaryRow>(
          `select w.id, w.name, m.role
   from workspaces w
   join memberships m on m.workspace_id = w.id
  where m.user_id = $1 and m.removed_at is null
  order by w.id`,
          [userId],
        ),
      );
      return result.rows.map(
        (row): WorkspaceSummary => ({
          workspaceId: row.id as WorkspaceId,
          name: row.name,
          role: row.role,
        }),
      );
    },
  };
};
