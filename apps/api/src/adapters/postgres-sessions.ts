import type {
  AgentCapabilities,
  LaneId,
  LaneWorktreeMetadata,
  SessionId,
  UserId,
  WorkspaceId,
  WorkspaceRole,
} from "@codehaven/contracts";
import type { Pool } from "pg";
import type {
  LaneAgentStatus,
  LaneCoordinationState,
  LanePort,
  SessionPort,
  StoredLane,
  StoredSession,
  StoredSessionParticipant,
} from "../ports.ts";
import { inWorkspace } from "./postgres-context.ts";

/**
 * `SessionPort` and `LanePort` against migration 0010's two tables.
 *
 * EVERY STATEMENT RUNS INSIDE `inWorkspace`. Both tables are policed with
 * `force row level security`, so a statement without `codehaven.workspace_id`
 * matches zero rows and reports success — the defect `revokeInvitation` shipped
 * with once. The port takes the workspace id on every method precisely so the
 * adapter cannot forget it, and `inWorkspace` makes forgetting it a compile
 * error rather than a silent empty result.
 *
 * THE THREE BEHAVIOURS A MEMORY ADAPTER CAN ONLY SIMULATE
 *
 * - `createSession` writes two rows in ONE transaction. A session that
 *   committed without its creator is a session nobody can join, and the port
 *   gives a caller no way to write the first without the second.
 * - `closeSession` and `markLaneLeft` keep the FIRST timestamp: `coalesce`
 *   inside the update, so a retried end re-dates nothing. The table's
 *   `(state = 'closed') = (closed_at is not null)` check makes a second write
 *   with a later time legal, which is exactly why the coalesce has to be in the
 *   statement rather than in the caller.
 * - `addParticipant` REACTIVATES a removed row rather than inserting a second
 *   one. The unique constraint is `(session_id, user_id)`, so the conflict
 *   target is the pair and the `do update ... where removed_at is not null`
 *   makes a live row a no-op: zero rows affected is `false`, which is the
 *   "already a participant" answer the service reports as a conflict.
 */

type SessionRow = {
  readonly id: string;
  readonly workspace_id: string;
  readonly goal: string;
  readonly base_commit: string;
  readonly state: "open" | "closed";
  readonly created_by: string;
  readonly created_at: Date;
  readonly closed_at: Date | null;
};

const SESSION_COLUMNS = `id, workspace_id, goal, base_commit, state, created_by, created_at, closed_at`;

const toStoredSession = (row: SessionRow): StoredSession => ({
  sessionId: row.id as SessionId,
  workspaceId: row.workspace_id as WorkspaceId,
  goal: row.goal,
  baseCommit: row.base_commit,
  state: row.state,
  createdBy: row.created_by as UserId,
  createdAt: row.created_at.toISOString(),
  ...(row.closed_at === null ? {} : { closedAt: row.closed_at.toISOString() }),
});

type ParticipantRow = {
  readonly id: string;
  readonly workspace_id: string;
  readonly session_id: string;
  readonly user_id: string;
  readonly joined_as_role: WorkspaceRole;
  readonly joined_at: Date;
  readonly removed_at: Date | null;
};

const PARTICIPANT_COLUMNS = `id, workspace_id, session_id, user_id, joined_as_role, joined_at, removed_at`;

const toStoredParticipant = (row: ParticipantRow): StoredSessionParticipant => ({
  sessionId: row.session_id as SessionId,
  workspaceId: row.workspace_id as WorkspaceId,
  userId: row.user_id as UserId,
  joinedAsRole: row.joined_as_role,
  joinedAt: row.joined_at.toISOString(),
  ...(row.removed_at === null ? {} : { removedAt: row.removed_at.toISOString() }),
});

type LaneRow = {
  readonly id: string;
  readonly workspace_id: string;
  readonly session_id: string;
  readonly actor_id: string;
  readonly provider_id: string;
  readonly capabilities: AgentCapabilities;
  readonly agent_status: LaneAgentStatus;
  readonly coordination_state: LaneCoordinationState;
  readonly joined_at: Date;
  readonly left_at: Date | null;
  readonly worktree_label: string | null;
  readonly worktree_branch: string | null;
  readonly worktree_base_commit: string | null;
  readonly worktree_state: LaneWorktreeMetadata["state"] | null;
};

const LANE_COLUMNS = `id, workspace_id, session_id, actor_id, provider_id, capabilities,
       agent_status, coordination_state, joined_at, left_at,
       worktree_label, worktree_branch, worktree_base_commit, worktree_state`;

const toStoredLane = (row: LaneRow): StoredLane => ({
  laneId: row.id as LaneId,
  workspaceId: row.workspace_id as WorkspaceId,
  sessionId: row.session_id as SessionId,
  actorId: row.actor_id as UserId,
  providerId: row.provider_id as StoredLane["providerId"],
  capabilities: row.capabilities,
  agentStatus: row.agent_status,
  coordinationState: row.coordination_state,
  ...(row.worktree_label === null ||
  row.worktree_branch === null ||
  row.worktree_base_commit === null ||
  row.worktree_state === null
    ? {}
    : {
        worktree: {
          label: row.worktree_label,
          branch: row.worktree_branch,
          baseCommit: row.worktree_base_commit,
          state: row.worktree_state,
        },
      }),
  joinedAt: row.joined_at.toISOString(),
  ...(row.left_at === null ? {} : { leftAt: row.left_at.toISOString() }),
});

export type PostgresSessionPorts = {
  readonly sessions: SessionPort;
  readonly lanes: LanePort;
};

export const createPostgresSessionPorts = (options: {
  readonly pool: Pool;
  /** `session_participants.id` — the one id the port's types do not carry. */
  readonly nextId: () => string;
}): PostgresSessionPorts => {
  const { pool, nextId } = options;

  const sessions: SessionPort = {
    createSession: async (session, creator) =>
      // One transaction, two inserts. `on conflict (id) do nothing returning id`
      // is the decision: zero rows means the id is taken, and the participant
      // insert below never runs — so a refused create leaves no trace, rather
      // than a participant row pointing at someone else's session.
      inWorkspace(pool, session.workspaceId, async (client) => {
        const inserted = await client.query<{ id: string }>(
          `insert into sessions (id, workspace_id, goal, base_commit, state, created_by, created_at, closed_at)
values ($1, $2, $3, $4, $5, $6, $7, $8)
on conflict (id) do nothing
returning id`,
          [
            session.sessionId,
            session.workspaceId,
            session.goal,
            session.baseCommit,
            session.state,
            session.createdBy,
            session.createdAt,
            session.closedAt ?? null,
          ],
        );
        if (inserted.rowCount !== 1) {
          return false;
        }
        // The creator, in the same transaction. A failure here rolls the
        // session back with it — which is the whole point of doing it here.
        await client.query(
          `insert into session_participants (id, workspace_id, session_id, user_id, joined_as_role, joined_at, removed_at)
values ($1, $2, $3, $4, $5, $6, $7)`,
          [
            nextId(),
            creator.workspaceId,
            creator.sessionId,
            creator.userId,
            creator.joinedAsRole,
            creator.joinedAt,
            creator.removedAt ?? null,
          ],
        );
        return true;
      }),

    findSession: async (workspaceId, sessionId) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<SessionRow>(
          `select ${SESSION_COLUMNS} from sessions where id = $1 and workspace_id = $2`,
          [sessionId, workspaceId],
        ),
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredSession(row);
    },

    listSessions: async (workspaceId) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<SessionRow>(
          `select ${SESSION_COLUMNS} from sessions where workspace_id = $1 order by created_at, id`,
          [workspaceId],
        ),
      );
      return result.rows.map(toStoredSession);
    },

    closeSession: async (workspaceId, sessionId, at) => {
      // `coalesce` keeps the first closing time and `state = 'closed'` makes the
      // statement idempotent. One statement covers all three cases: absent
      // (zero rows), open (closes), closed (rewrites the same value).
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<SessionRow>(
          `update sessions
   set state = 'closed',
       closed_at = coalesce(closed_at, $3),
       updated_at = $3
 where id = $1 and workspace_id = $2
 returning ${SESSION_COLUMNS}`,
          [sessionId, workspaceId, at],
        ),
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredSession(row);
    },

    addParticipant: async (participant) => {
      // The conflict target is the unique pair, and the guarded update is what
      // makes a live row a no-op instead of a silent re-join. Zero rows is
      // `false`: someone is already in the session under this id.
      const result = await inWorkspace(pool, participant.workspaceId, (client) =>
        client.query<{ id: string }>(
          `insert into session_participants (id, workspace_id, session_id, user_id, joined_as_role, joined_at, removed_at)
values ($1, $2, $3, $4, $5, $6, $7)
on conflict (session_id, user_id) do update
   set joined_as_role = excluded.joined_as_role,
       joined_at = excluded.joined_at,
       removed_at = excluded.removed_at
 where session_participants.removed_at is not null
returning id`,
          [
            nextId(),
            participant.workspaceId,
            participant.sessionId,
            participant.userId,
            participant.joinedAsRole,
            participant.joinedAt,
            participant.removedAt ?? null,
          ],
        ),
      );
      return result.rowCount === 1;
    },

    findParticipant: async (workspaceId, sessionId, userId) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<ParticipantRow>(
          `select ${PARTICIPANT_COLUMNS}
   from session_participants
  where workspace_id = $1 and session_id = $2 and user_id = $3`,
          [workspaceId, sessionId, userId],
        ),
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredParticipant(row);
    },

    listParticipants: async (workspaceId, sessionId) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<ParticipantRow>(
          `select ${PARTICIPANT_COLUMNS}
   from session_participants
  where workspace_id = $1 and session_id = $2
  order by joined_at, user_id`,
          [workspaceId, sessionId],
        ),
      );
      return result.rows.map(toStoredParticipant);
    },

    removeParticipant: async (workspaceId, sessionId, userId, at) => {
      // Idempotent: a second removal leaves the first stamp, so "when did they
      // leave" is a fact rather than the time of the last request.
      await inWorkspace(pool, workspaceId, (client) =>
        client.query(
          `update session_participants
   set removed_at = coalesce(removed_at, $4)
 where workspace_id = $1 and session_id = $2 and user_id = $3`,
          [workspaceId, sessionId, userId, at],
        ),
      );
    },
  };

  const lanes: LanePort = {
    saveLane: async (lane) => {
      // `capabilities` is jsonb: the object goes over the wire as JSON text so
      // the stored document is the caller's, byte for byte, rather than
      // whatever the driver's serializer decides.
      const result = await inWorkspace(pool, lane.workspaceId, (client) =>
        client.query<{ id: string }>(
          `insert into lanes (id, workspace_id, session_id, actor_id, provider_id, capabilities,
                    agent_status, coordination_state, joined_at, left_at)
values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
on conflict (id) do nothing
returning id`,
          [
            lane.laneId,
            lane.workspaceId,
            lane.sessionId,
            lane.actorId,
            lane.providerId,
            JSON.stringify(lane.capabilities),
            lane.agentStatus,
            lane.coordinationState,
            lane.joinedAt,
            lane.leftAt ?? null,
          ],
        ),
      );
      return result.rowCount === 1;
    },

    attachLaneWorktree: async (workspaceId, laneId, metadata, at) =>
      inWorkspace(pool, workspaceId, async (client) => {
        const attached = await client.query<LaneRow>(
          `update lanes
      set worktree_label = $3,
          worktree_branch = $4,
          worktree_base_commit = $5,
          worktree_state = $6,
          updated_at = $7
    where id = $1
      and workspace_id = $2
      and left_at is null
      and worktree_label is null
    returning ${LANE_COLUMNS}`,
          [
            laneId,
            workspaceId,
            metadata.label,
            metadata.branch,
            metadata.baseCommit,
            metadata.state,
            at,
          ],
        );
        const attachedRow = attached.rows[0];
        if (attachedRow !== undefined) {
          return toStoredLane(attachedRow);
        }

        const existing = await client.query<LaneRow>(
          `select ${LANE_COLUMNS} from lanes where id = $1 and workspace_id = $2`,
          [laneId, workspaceId],
        );
        const row = existing.rows[0];
        if (row === undefined || row.left_at !== null) {
          return undefined;
        }
        const current = toStoredLane(row);
        if (
          current.worktree?.label === metadata.label &&
          current.worktree.branch === metadata.branch &&
          current.worktree.baseCommit === metadata.baseCommit &&
          current.worktree.state === metadata.state
        ) {
          return current;
        }
        return "conflict";
      }),

    findLane: async (workspaceId, laneId) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<LaneRow>(
          `select ${LANE_COLUMNS} from lanes where id = $1 and workspace_id = $2`,
          [laneId, workspaceId],
        ),
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredLane(row);
    },

    listLanes: async (workspaceId, sessionId) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<LaneRow>(
          `select ${LANE_COLUMNS}
   from lanes
  where workspace_id = $1 and session_id = $2
  order by joined_at, id`,
          [workspaceId, sessionId],
        ),
      );
      return result.rows.map(toStoredLane);
    },

    setLaneAgentStatus: async (workspaceId, laneId, status, at) => {
      // `left_at is null` is the compare-and-set, and it is not decoration: a
      // heartbeat that was in flight when the lane left must not move it back to
      // `working`. It writes `agent_status` only — never `coordination_state`,
      // which belongs to the engine.
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<LaneRow>(
          `update lanes
   set agent_status = $2,
       updated_at = $4
 where id = $1 and workspace_id = $3 and left_at is null
 returning ${LANE_COLUMNS}`,
          [laneId, status, workspaceId, at],
        ),
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredLane(row);
    },

    markLaneLeft: async (workspaceId, laneId, at) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<LaneRow>(
          `update lanes
   set left_at = coalesce(left_at, $3),
       updated_at = $3
 where id = $1 and workspace_id = $2
 returning ${LANE_COLUMNS}`,
          [laneId, workspaceId, at],
        ),
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredLane(row);
    },
  };

  return { sessions, lanes };
};
