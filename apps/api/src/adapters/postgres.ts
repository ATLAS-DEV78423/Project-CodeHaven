import { randomUUID } from "node:crypto";
import type { DeviceId, UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import { Pool } from "pg";
import type {
  AccountPort,
  ActivityPort,
  AuditPort,
  ChallengePort,
  CommentPort,
  CommentPorts,
  CredentialPort,
  InvitationPort,
  LaneEventPort,
  LanePort,
  MembershipPort,
  MembershipWritePort,
  MemoryPort,
  MessagePort,
  NotificationPort,
  PlanPort,
  PresencePort,
  PresencePorts,
  RepositoryLinkPort,
  SessionPort,
  SessionPorts,
  SnapshotPort,
  StoredDevice,
  StoredMembership,
  TokenPort,
  WorkspacePort,
} from "../ports.ts";
import { createPostgresActivityPort } from "./postgres-activity.ts";
import { createPostgresCommentPort } from "./postgres-comments.ts";
import { asUser, inWorkspace } from "./postgres-context.ts";
import { createPostgresCredentialPorts } from "./postgres-credentials.ts";
import { createPostgresInvitationPorts } from "./postgres-invitations.ts";
import { createPostgresLaneEventPort } from "./postgres-lane-events.ts";
import { createPostgresMemoryPort } from "./postgres-memory-fabric.ts";
import { createPostgresMessagePort } from "./postgres-messages.ts";
import { createPostgresNotificationPort } from "./postgres-notifications.ts";
import { createPostgresPlanPort } from "./postgres-plan.ts";
import { createPostgresPresencePort } from "./postgres-presence.ts";
import { createPostgresSessionPorts } from "./postgres-sessions.ts";
import { createPostgresSnapshotPort } from "./postgres-snapshots.ts";
import { createPostgresWorkspacePort } from "./postgres-workspaces.ts";

/**
 * Every port against Postgres, behind one entry point.
 *
 * The workspace context — `codehaven.workspace_id`, set transaction-locally —
 * is what the row-level security policies in migration 0005 read. The helper
 * lives in `postgres-context.ts` alongside the two pre-membership settings
 * migration 0007 adds; this file is the device and membership half of the
 * store, and it composes the rest.
 *
 * Every method is one parameterized statement: values never reach the SQL text,
 * only `$1, $2, ...` placeholders do. The adapter only ever sees hashes; a raw
 * token has no path through here.
 *
 * `collaboration` is the composite the server takes, and it is here rather than
 * assembled at a call site because the six ports in it must be the SAME
 * instances the rest of the surface uses. A second `memberships` or a second
 * `audit` built beside them would read the same rows through a different pool
 * and, in the audit case, write to a different sequence of ids.
 */

/**
 * A `devices` row as `pg` returns it.
 *
 * `workspace_id` and `role` are nullable: a user-scoped device — one issued
 * before the user chose a workspace — holds neither until `select` binds it.
 * Migration 0006 dropped the `not null` constraints 0003 had imposed, because
 * `saveDevice` would otherwise have raised 23502 on the first such session.
 */
type DeviceRow = {
  readonly id: string;
  readonly user_id: string;
  readonly workspace_id: string | null;
  readonly role: WorkspaceRole | null;
  readonly access_token_hash: string;
  readonly refresh_hash: string;
  readonly access_expires_at: Date;
  readonly refresh_expires_at: Date;
  readonly revoked_at: Date | null;
};

/** The one place snake_case becomes `StoredDevice`. */
const toStoredDevice = (row: DeviceRow, removedAt: Date | null): StoredDevice => ({
  deviceId: row.id as DeviceId,
  userId: row.user_id as UserId,
  ...(row.workspace_id === null ? {} : { workspaceId: row.workspace_id as WorkspaceId }),
  ...(row.role === null ? {} : { role: row.role }),
  tokenHash: row.access_token_hash,
  refreshHash: row.refresh_hash,
  accessExpiresAt: row.access_expires_at.toISOString(),
  refreshExpiresAt: row.refresh_expires_at.toISOString(),
  ...(row.revoked_at === null ? {} : { revokedAt: row.revoked_at.toISOString() }),
  ...(removedAt === null ? {} : { removedAt: removedAt.toISOString() }),
});

/** One device, by its id. No join: `memberships` is policed and this is not. */
const SELECT_DEVICE = `select id, user_id, workspace_id, role,
       access_token_hash, refresh_hash, access_expires_at, refresh_expires_at,
       revoked_at
  from devices`;

/**
 * The device list for ONE user, read under `codehaven.user_id`.
 *
 * Here the join is correct, because `memberships_self_read` (0007, recreated by
 * 0008) exposes exactly the caller's own membership rows — and that is the
 * setting this runs under. The same join on the pool returns nothing at all,
 * which is the defect `removedAtFor` exists to fix.
 */
const SELECT_DEVICES_FOR_USER = `select d.id, d.user_id, d.workspace_id, d.role,
       d.access_token_hash, d.refresh_hash, d.access_expires_at, d.refresh_expires_at,
       d.revoked_at, m.removed_at
  from devices d
  left join memberships m
    on m.user_id = d.user_id and m.workspace_id = d.workspace_id
 where d.user_id = $1
 order by d.created_at, d.id`;

/** Every port the API can persist, backed by one pool. */
export type PostgresPorts = {
  readonly devices: TokenPort;
  readonly memberships: MembershipPort;
  readonly workspaces: WorkspacePort;
  readonly invitations: InvitationPort;
  readonly membershipWrites: MembershipWritePort;
  readonly audit: AuditPort;
  readonly repositoryLinks: RepositoryLinkPort;
  readonly accounts: AccountPort;
  readonly credentials: CredentialPort;
  readonly challenges: ChallengePort;
  readonly sessions: SessionPort;
  readonly lanes: LanePort;
  readonly plan: PlanPort;
  readonly activity: ActivityPort;
  readonly comments: CommentPort;
  readonly presence: PresencePort;
  readonly memory: MemoryPort;
  /** The durable lane-event log (ADR-0009, migration 0015). */
  readonly laneEvents: LaneEventPort;
  /** The published-snapshot store (CP6.7, migration 0016). */
  readonly snapshots: SnapshotPort;
  /** The notification store (migration 0018), which the drain writes and the routes read. */
  readonly notifications: NotificationPort;
  /** The agent-to-agent message store (I7, migration 0019). */
  readonly messages: MessagePort;
  /** The control plane's six ports, shaped for `createApiServer`'s `sessionPorts`. */
  readonly collaboration: SessionPorts;
  /** The comment surface's six ports, shaped for `createApiServer`'s `commentPorts`. */
  readonly commentPorts: CommentPorts;
  /** The presence surface's three ports, shaped for `createApiServer`'s `presencePorts`. */
  readonly presencePorts: PresencePorts;
};

export const createPostgresPorts = (options: {
  readonly pool: Pool;
  /**
   * Row ids the ports do not supply — a membership, an invitation record, a
   * credential, a challenge, a session participant, a dependency edge. Injected
   * so a test can pin them; defaults to `randomUUID`.
   */
  readonly nextId?: () => string;
  /** The store's clock for `recorded_at`; defaults to the wall clock. */
  readonly now?: () => Date;
}): PostgresPorts => {
  const { pool } = options;
  const nextId = options.nextId ?? randomUUID;
  const now = options.now ?? ((): Date => new Date());
  const workspaces = createPostgresWorkspacePort({ pool });
  const invitationPorts = createPostgresInvitationPorts(
    options.nextId === undefined ? { pool } : { pool, nextId: options.nextId },
  );
  const credentialPorts = createPostgresCredentialPorts(
    options.nextId === undefined ? { pool } : { pool, nextId: options.nextId },
  );
  const sessionPorts = createPostgresSessionPorts({ pool, nextId });
  const plan = createPostgresPlanPort({ pool, nextId });
  const activity = createPostgresActivityPort({ pool, now });
  const comments = createPostgresCommentPort({ pool });
  const presence = createPostgresPresencePort({ pool, nextId });
  const memory = createPostgresMemoryPort({ pool, nextId });
  const laneEvents = createPostgresLaneEventPort(pool);
  const snapshots = createPostgresSnapshotPort(pool);
  const notifications = createPostgresNotificationPort(pool);
  const messages = createPostgresMessagePort(pool);

  /**
   * The membership's removal time for one device, or `null`.
   *
   * A SECOND STATEMENT, and this is the correction of a claim that was never
   * true: `devices` carries no policy, but `memberships` is policed with
   * `force row level security`, so the left join this adapter used to run on
   * the pool returned `null` for `removed_at` on every connection that was not
   * a superuser. `removedAt` is the ONLY thing that kills an access token when
   * a membership is removed (`isInactive` in `auth/tokens.ts`), so a removed
   * member's device kept working until its token expired — the exact guarantee
   * `StoredDevice` documents. Nobody saw it because the file had never run
   * against a database.
   *
   * The read runs under `codehaven.user_id`, which is the setting
   * `memberships_self_read` (0007) reads: it exposes the caller's own
   * membership rows and nothing else, so this cannot reach another tenant's.
   * The user id comes from the device row that was just read, never from a
   * caller.
   *
   * Cost: one extra round trip on a workspace-scoped device lookup. The
   * alternative — a `security definer` function or a BYPASSRLS role — is what
   * ADR-0002 rejected, and it would weaken the boundary for every query rather
   * than pay for one.
   */
  const removedAtFor = async (userId: string, workspaceId: string | null): Promise<Date | null> => {
    if (workspaceId === null) {
      // A user-scoped device has no membership yet; `select` creates one.
      return null;
    }
    const result = await asUser(pool, userId, (client) =>
      client.query<{ removed_at: Date | null }>(
        `select removed_at from memberships where user_id = $1 and workspace_id = $2`,
        [userId, workspaceId],
      ),
    );
    return result.rows[0]?.removed_at ?? null;
  };

  const devices: TokenPort = {
    saveDevice: async (device) => {
      // Upsert keyed by `deviceId`: sign-in is the only writer, and re-issuing
      // a device id must replace its pair, not fail on the primary key.
      await pool.query(
        `insert into devices (id, user_id, workspace_id, role, access_token_hash, refresh_hash, access_expires_at, refresh_expires_at)
values ($1, $2, $3, $4, $5, $6, $7, $8)
on conflict (id) do update set
  user_id = excluded.user_id,
  workspace_id = excluded.workspace_id,
  role = excluded.role,
  access_token_hash = excluded.access_token_hash,
  refresh_hash = excluded.refresh_hash,
  access_expires_at = excluded.access_expires_at,
  refresh_expires_at = excluded.refresh_expires_at,
  updated_at = now()`,
        [
          device.deviceId,
          device.userId,
          device.workspaceId,
          device.role,
          device.tokenHash,
          device.refreshHash,
          device.accessExpiresAt,
          device.refreshExpiresAt,
        ],
      );
    },

    findDeviceByAccessHash: async (hash) => {
      const result = await pool.query<DeviceRow>(`${SELECT_DEVICE} where access_token_hash = $1`, [
        hash,
      ]);
      const row = result.rows[0];
      if (row === undefined) {
        return undefined;
      }
      return toStoredDevice(row, await removedAtFor(row.user_id, row.workspace_id));
    },

    findDeviceByRefreshHash: async (hash) => {
      const result = await pool.query<DeviceRow>(`${SELECT_DEVICE} where refresh_hash = $1`, [
        hash,
      ]);
      const row = result.rows[0];
      if (row === undefined) {
        return undefined;
      }
      return toStoredDevice(row, await removedAtFor(row.user_id, row.workspace_id));
    },

    revokeDevice: async (deviceId, at) => {
      // `revoked_at is null` makes it idempotent by construction.
      await pool.query(
        `update devices set revoked_at = $1, updated_at = now() where id = $2 and revoked_at is null`,
        [at, deviceId],
      );
    },

    bindDevice: async (deviceId, binding) => {
      // What workspace selection writes: the scope the caller chose, in one
      // statement. The membership was already established; this records it on
      // the device so the very next request from it is workspace-scoped.
      await pool.query(
        `update devices set workspace_id = $1, role = $2, updated_at = now() where id = $3`,
        [binding.workspaceId, binding.role, deviceId],
      );
    },

    updateRoleForUser: async (userId, workspaceId, role) => {
      // `devices` has no row-level policy (it is the authentication path), so
      // this needs no tenant context — the workspace id is in the predicate.
      await pool.query(
        `update devices set role = $3, updated_at = now()
 where user_id = $1 and workspace_id = $2 and revoked_at is null`,
        [userId, workspaceId, role],
      );
    },

    rotateDevice: async (device, expected) => {
      // The compare-and-swap that closes the race: the row moves only while
      // the refresh hash the caller presented is still the one on it. Two
      // concurrent refreshes of one device therefore cannot both succeed —
      // the loser's update matches zero rows — so one refresh token can
      // never mint two valid pairs.
      const result = await pool.query(
        `update devices set
   access_token_hash = $1,
   refresh_hash = $2,
   access_expires_at = $3,
   refresh_expires_at = $4,
   updated_at = now()
 where id = $5 and refresh_hash = $6 and revoked_at is null
 returning id`,
        [
          device.tokenHash,
          device.refreshHash,
          device.accessExpiresAt,
          device.refreshExpiresAt,
          device.deviceId,
          expected.refreshHash,
        ],
      );
      return result.rowCount === 1;
    },

    listDevicesForUser: async (userId) => {
      // Under `codehaven.user_id`, so the join to `memberships` is answered by
      // the self-read policy rather than by nothing. This is the one device
      // read where the join is correct.
      const result = await asUser(pool, userId, (client) =>
        client.query<DeviceRow & { removed_at: Date | null }>(SELECT_DEVICES_FOR_USER, [userId]),
      );
      return result.rows.map((row) => toStoredDevice(row, row.removed_at));
    },
  };

  const memberships: MembershipPort = {
    findMembership: async (userId, workspaceId) => {
      // An unknown workspace and a non-member both leave zero rows, so they
      // stay indistinguishable.
      //
      // This reads a table under row-level security, so it runs inside the
      // workspace context: without `codehaven.workspace_id` set the policy
      // matches nothing and every caller would look like a non-member.
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<{
          user_id: string;
          workspace_id: string;
          role: WorkspaceRole;
          removed_at: Date | null;
        }>(
          `select user_id, workspace_id, role, removed_at
   from memberships
  where user_id = $1 and workspace_id = $2`,
          [userId, workspaceId],
        ),
      );
      const row = result.rows[0];
      if (row === undefined) {
        return undefined;
      }
      const membership: StoredMembership = {
        userId: row.user_id as UserId,
        workspaceId: row.workspace_id as WorkspaceId,
        role: row.role,
        ...(row.removed_at === null ? {} : { removedAt: row.removed_at.toISOString() }),
      };
      return membership;
    },

    listOwners: async (workspaceId) => {
      // Inside the workspace context: `memberships` is under `force row level
      // security`, so a read outside it returns nothing — silently, which would
      // read as "no owners" and notify nobody.
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<{ user_id: string }>(
          `select user_id
   from memberships
  where workspace_id = $1
    and role = 'owner'
    and removed_at is null
  order by user_id`,
          [workspaceId],
        ),
      );
      return result.rows.map((row) => row.user_id as UserId);
    },
    listMemberships: async (workspaceId) => {
      // A removed row is not a member, so the filter is here rather than in the
      // route. Ordered by creation so the list is stable across reads.
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<{
          user_id: string;
          workspace_id: string;
          role: WorkspaceRole;
          removed_at: Date | null;
          created_at: Date;
        }>(
          `select user_id, workspace_id, role, removed_at, created_at
   from memberships
  where workspace_id = $1 and removed_at is null
  order by created_at asc, user_id asc`,
          [workspaceId],
        ),
      );
      return result.rows.map((row) => ({
        userId: row.user_id as UserId,
        workspaceId: row.workspace_id as WorkspaceId,
        role: row.role,
        createdAt: row.created_at.toISOString(),
      }));
    },
  };

  return {
    devices,
    memberships,
    workspaces,
    invitations: invitationPorts.invitations,
    membershipWrites: invitationPorts.membershipWrites,
    audit: invitationPorts.audit,
    repositoryLinks: invitationPorts.repositoryLinks,
    accounts: credentialPorts.accounts,
    credentials: credentialPorts.credentials,
    challenges: credentialPorts.challenges,
    sessions: sessionPorts.sessions,
    lanes: sessionPorts.lanes,
    plan,
    activity,
    comments,
    presence,
    memory,
    laneEvents,
    snapshots,
    notifications,
    messages,
    collaboration: {
      sessions: sessionPorts.sessions,
      lanes: sessionPorts.lanes,
      plan,
      activity,
      memberships,
      audit: invitationPorts.audit,
    },
    commentPorts: {
      comments,
      sessions: sessionPorts.sessions,
      memberships,
      plan,
      activity,
      repositoryLinks: invitationPorts.repositoryLinks,
    },
    presencePorts: {
      presence,
      sessions: sessionPorts.sessions,
      memberships,
    },
  };
};

/**
 * Wires a fresh pool to `databaseUrl`.
 *
 * It OWNS that pool and never returns it, so no caller can `end()` it: anything
 * that must close what it opens — a server, a script, a test — must inject its
 * own pool into `createPostgresPorts` instead, the way `apps/api/src/main.ts`
 * does. Use this only where the pool is meant to live as long as the process.
 */
export const createPostgresPortsFromUrl = (databaseUrl: string) =>
  createPostgresPorts({ pool: new Pool({ connectionString: databaseUrl }) });
