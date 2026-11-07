import { randomUUID } from "node:crypto";
import type { UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import type { Pool } from "pg";
import type {
  AuditPort,
  InvitationId,
  InvitationPort,
  MembershipWritePort,
  RepositoryLinkPort,
  StoredAuditEvent,
  StoredInvitation,
  StoredRepositoryLink,
} from "../ports.ts";
import { inWorkspace, withInvitationToken } from "./postgres-context.ts";

/**
 * The invitation-side ports against Postgres.
 *
 * Four ports, one file, because they share a store: an accepted invitation
 * writes a membership, a revoked one writes an audit event, and a preview reads
 * the repository link the invitation's workspace carries.
 *
 * The context discipline is the whole design. `invitations` is under
 * row-level security keyed on `codehaven.workspace_id`, and two of the five
 * invitation operations run before a workspace is known:
 *
 * - `findByTokenHash` and `acceptInvitation` receive only a token hash. They
 *   cannot name a workspace until they have read the row, so they run under
 *   `codehaven.invitation_token_hash` — migration 0007's narrow policy, which
 *   reaches exactly the invitation that hash names.
 * - `saveInvitation`, `listInvitations` and `revokeInvitation` already know
 *   their workspace, so they run under the tenant context.
 *
 * `revokeInvitation` takes the workspace id for that reason. It is not a
 * convenience: without a context the update matches zero rows, so revocation
 * would report success and change nothing.
 */

type InvitationRow = {
  readonly id: string;
  readonly workspace_id: string;
  readonly created_by: string;
  readonly token_hash: string;
  readonly role: WorkspaceRole;
  readonly expires_at: Date;
  readonly max_uses: number;
  readonly use_count: number;
  readonly revoked_at: Date | null;
  readonly accepted_at: Date | null;
};

const SELECT_INVITATION = `select id, workspace_id, created_by, token_hash, role,
       expires_at, max_uses, use_count, revoked_at, accepted_at
  from invitations`;

const toStoredInvitation = (row: InvitationRow): StoredInvitation => ({
  invitationId: row.id as InvitationId,
  workspaceId: row.workspace_id as WorkspaceId,
  createdBy: row.created_by as UserId,
  role: row.role,
  tokenHash: row.token_hash,
  expiresAt: row.expires_at.toISOString(),
  maxUses: row.max_uses,
  useCount: row.use_count,
  ...(row.revoked_at === null ? {} : { revokedAt: row.revoked_at.toISOString() }),
  ...(row.accepted_at === null ? {} : { acceptedAt: row.accepted_at.toISOString() }),
});

export type PostgresInvitationPorts = {
  readonly invitations: InvitationPort;
  readonly membershipWrites: MembershipWritePort;
  readonly audit: AuditPort;
  readonly repositoryLinks: RepositoryLinkPort;
};

export const createPostgresInvitationPorts = (options: {
  readonly pool: Pool;
  /** Row ids the ports do not supply. Injected so a test can pin them. */
  readonly nextId?: () => string;
}): PostgresInvitationPorts => {
  const { pool } = options;
  const nextId = options.nextId ?? ((): string => randomUUID());

  const invitations: InvitationPort = {
    saveInvitation: async (invitation) => {
      // An insert keyed by id, and an upsert so re-saving the same invitation
      // replaces it rather than failing on the primary key. `token_hash` is
      // unique too: a second invitation reusing a hash raises, which is the
      // behaviour the caller wants — one token, one invite.
      await inWorkspace(pool, invitation.workspaceId, (client) =>
        client.query(
          `insert into invitations (id, workspace_id, created_by, token_hash, role, expires_at, max_uses, use_count, revoked_at, accepted_at)
values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
on conflict (id) do update set
  role = excluded.role,
  expires_at = excluded.expires_at,
  max_uses = excluded.max_uses,
  use_count = excluded.use_count,
  revoked_at = excluded.revoked_at,
  accepted_at = excluded.accepted_at,
  updated_at = now()`,
          [
            invitation.invitationId,
            invitation.workspaceId,
            invitation.createdBy,
            invitation.tokenHash,
            invitation.role,
            invitation.expiresAt,
            invitation.maxUses,
            invitation.useCount,
            invitation.revokedAt ?? null,
            invitation.acceptedAt ?? null,
          ],
        ),
      );
    },

    listInvitations: async (workspaceId) => {
      // This list is also the ownership check the revoke and regenerate routes
      // rely on: an id from another workspace is simply not in it.
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<InvitationRow>(
          `${SELECT_INVITATION} where workspace_id = $1 order by created_at, id`,
          [workspaceId],
        ),
      );
      return result.rows.map(toStoredInvitation);
    },

    findByTokenHash: async (tokenHash) => {
      // The preview lookup. It runs under the token context because the
      // workspace is what it is trying to discover; the tenant policy cannot
      // match a row it has no workspace for.
      const result = await withInvitationToken(pool, tokenHash, (client) =>
        client.query<InvitationRow>(`${SELECT_INVITATION} where token_hash = $1`, [tokenHash]),
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredInvitation(row);
    },

    acceptInvitation: async (tokenHash, at) => {
      // The atomic accept: the decision and the increment are one statement.
      //
      // A read-then-write split would let two concurrent submissions of one
      // token both read `use_count = 0` and both write `1`, burning two uses on
      // a single-use invite. Every guard is in the WHERE clause, so zero rows
      // means unknown, revoked, expired or exhausted — four cases collapsed
      // into one `undefined` with no reason code, exactly as the port says.
      const result = await withInvitationToken(pool, tokenHash, (client) =>
        client.query<InvitationRow>(
          `update invitations
   set use_count = use_count + 1, accepted_at = $2, updated_at = now()
 where token_hash = $1
   and revoked_at is null
   and expires_at > $2
   and use_count < max_uses
returning id, workspace_id, created_by, token_hash, role,
          expires_at, max_uses, use_count, revoked_at, accepted_at`,
          [tokenHash, at],
        ),
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredInvitation(row);
    },

    revokeInvitation: async (workspaceId, invitationId, at) => {
      // `revoked_at is null` makes it idempotent by construction: revoking
      // twice leaves the first timestamp, which is the true one.
      await inWorkspace(pool, workspaceId, (client) =>
        client.query(
          `update invitations set revoked_at = $1, updated_at = now() where id = $2 and revoked_at is null`,
          [at, invitationId],
        ),
      );
    },
  };

  const membershipWrites: MembershipWritePort = {
    addMembership: async (membership) => {
      // `unique (workspace_id, user_id)` makes a second row impossible, so
      // re-adding a removed member reactivates the one row instead of
      // inserting another — and adding a live member updates the role rather
      // than raising. Clearing `removed_at` is what makes the reactivation
      // visible to the very next `findMembership`.
      await inWorkspace(pool, membership.workspaceId, (client) =>
        client.query(
          `insert into memberships (id, workspace_id, user_id, role, removed_at)
values ($1, $2, $3, $4, $5)
on conflict (workspace_id, user_id) do update set
  role = excluded.role,
  removed_at = excluded.removed_at,
  updated_at = now()`,
          [
            nextId(),
            membership.workspaceId,
            membership.userId,
            membership.role,
            membership.removedAt ?? null,
          ],
        ),
      );
    },

    removeMembership: async (userId, workspaceId, at) => {
      // Neither this nor `addMembership` reports whether a row moved: the
      // route consults the read port first and answers `not_found` when there
      // is no live membership, so a removal of a stranger and a removal of an
      // already-removed member leave through the same door.
      await inWorkspace(pool, workspaceId, (client) =>
        client.query(
          `update memberships set removed_at = $3, updated_at = now()
 where user_id = $1 and workspace_id = $2 and removed_at is null`,
          [userId, workspaceId, at],
        ),
      );
    },

    updateRole: async (userId, workspaceId, role) => {
      // Only a live row moves. A removed membership has no role to change, and
      // the route has already answered `not_found` for one, so this cannot
      // resurrect a row.
      await inWorkspace(pool, workspaceId, (client) =>
        client.query(
          `update memberships set role = $3, updated_at = now()
 where user_id = $1 and workspace_id = $2 and removed_at is null`,
          [userId, workspaceId, role],
        ),
      );
    },
  };

  const audit: AuditPort = {
    recordAuditEvent: async (event: StoredAuditEvent) => {
      // One insert and nothing else: the table has no `updated_at`, and 0005
      // grants it no UPDATE or DELETE policy, so an event cannot be rewritten
      // or erased through this connection.
      //
      // `metadata` is bound as JSON text and cast, so the column's jsonb type
      // does the parsing and the adapter never concatenates JSON into SQL.
      await inWorkspace(pool, event.workspaceId, (client) =>
        client.query(
          `insert into audit_events (id, workspace_id, actor_user_id, action, target_type, target_id, metadata, created_at)
values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
          [
            event.eventId,
            event.workspaceId,
            event.actorUserId,
            event.action,
            event.targetType,
            event.targetId ?? null,
            JSON.stringify(event.metadata),
            event.createdAt,
          ],
        ),
      );
    },
  };

  const repositoryLinks: RepositoryLinkPort = {
    findRepositoryLink: async (workspaceId) => {
      // The preview reads this before the invitee is a member, but it always
      // knows the workspace: the invitation it just looked up carries it. So
      // this is an ordinary tenant-scoped read, not a pre-membership one —
      // the adapter is handed the id it acts in, exactly like every other
      // workspace-scoped statement.
      //
      // One row, deterministically: the table permits several links per
      // workspace and the port describes a single identity.
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<{ workspace_id: string; remote_url: string; default_branch: string }>(
          `select workspace_id, remote_url, default_branch
   from repository_links
  where workspace_id = $1
  order by created_at, id
  limit 1`,
          [workspaceId],
        ),
      );
      const row = result.rows[0];
      if (row === undefined) {
        return undefined;
      }
      const link: StoredRepositoryLink = {
        workspaceId: row.workspace_id as WorkspaceId,
        remoteUrl: row.remote_url,
        defaultBranch: row.default_branch,
      };
      return link;
    },

    saveRepositoryLink: async (input) => {
      // One transaction, one workspace context, two statements. The delete is
      // what makes this a REPLACEMENT rather than an append: `0002` allows
      // several links per workspace and the read above takes the oldest, so an
      // insert-only save would leave the previous identity being returned for
      // ever — a write that reports success and changes nothing observable.
      //
      // Both statements run under `codehaven.workspace_id`, so the tenant
      // policy covers the delete as well: a mismatched workspace id removes
      // nothing and the insert is refused, rather than reaching across tenants.
      const row = await inWorkspace(pool, input.workspaceId, async (client) => {
        await client.query("delete from repository_links where workspace_id = $1", [
          input.workspaceId,
        ]);
        const inserted = await client.query<{
          workspace_id: string;
          remote_url: string;
          default_branch: string;
          confirmed_by: string | null;
          confirmed_at: Date | null;
          confirmed_head: string | null;
        }>(
          `insert into repository_links
     (id, workspace_id, remote_url, default_branch, confirmed_by, confirmed_at, confirmed_head)
values ($1, $2, $3, $4, $5, $6, $7)
returning workspace_id, remote_url, default_branch, confirmed_by, confirmed_at, confirmed_head`,
          [
            randomUUID(),
            input.workspaceId,
            input.remoteUrl,
            input.defaultBranch,
            input.confirmedBy,
            input.confirmedAt,
            input.confirmedHead,
          ],
        );
        return inserted.rows[0];
      });

      if (row === undefined) {
        throw new Error("the repository link insert returned no row");
      }

      return {
        workspaceId: row.workspace_id as WorkspaceId,
        remoteUrl: row.remote_url,
        defaultBranch: row.default_branch,
        ...(row.confirmed_by === null ? {} : { confirmedBy: row.confirmed_by as UserId }),
        ...(row.confirmed_at === null ? {} : { confirmedAt: row.confirmed_at.toISOString() }),
        ...(row.confirmed_head === null ? {} : { confirmedHead: row.confirmed_head }),
      };
    },
  };

  return { invitations, membershipWrites, audit, repositoryLinks };
};
