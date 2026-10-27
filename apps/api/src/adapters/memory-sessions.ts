import type { SessionId, UserId, WorkspaceId } from "@codehaven/contracts";
import type {
  LaneAgentStatus,
  LanePort,
  SessionPort,
  StoredLane,
  StoredSession,
  StoredSessionParticipant,
} from "../ports.ts";

/**
 * The in-memory reference implementations of `SessionPort` and `LanePort`.
 *
 * Same role as the other memory adapters: the executable statement of the port
 * contract, which the service tests import instead of re-declaring a store, and
 * against which a Postgres adapter is measured. Every method is one synchronous
 * step over one map, so a write is visible to the very next read.
 *
 * Three behaviours here are not arbitrary and a Postgres adapter must match
 * them exactly:
 *
 * - `createSession` writes the session AND its creator in one step, because the
 *   port does not offer the first without the second. A Postgres adapter must
 *   use one transaction for both inserts.
 * - `closeSession` is idempotent and returns `undefined` only when the session
 *   does not exist. It never reports "already closed" — the domain's
 *   `closeSession` returns a closed record unchanged, and a retried end must
 *   read as success.
 * - `addParticipant` REACTIVATES a removed row rather than inserting a second
 *   one, because `session_participants` is unique on `(session_id, user_id)`.
 *   Inserting over a live row throws, the way the constraint would.
 * - `setLaneAgentStatus` refuses a lane that has left. That is the
 *   compare-and-set the port documents: a heartbeat that was in flight when the
 *   lane left must not move it back to `working`.
 */

const participantKey = (sessionId: SessionId, userId: UserId): string => `${sessionId}:${userId}`;

/** A `SessionPort` backed by two maps, plus the state tests assert against. */
export type MemorySessionPort = SessionPort & {
  readonly sessions: Map<string, StoredSession>;
  readonly participants: Map<string, StoredSessionParticipant>;
};

export const createMemorySessionPort = (): MemorySessionPort => {
  const sessions = new Map<string, StoredSession>();
  const participants = new Map<string, StoredSessionParticipant>();

  return {
    sessions,
    participants,

    createSession: async (session, creator) => {
      // No `await` between the check and the two writes: that is the in-memory
      // form of the transaction the port requires, and a Postgres adapter that
      // splits them would be a different implementation rather than a slower
      // one.
      if (sessions.has(session.sessionId)) {
        return false;
      }
      sessions.set(session.sessionId, session);
      participants.set(participantKey(creator.sessionId, creator.userId), creator);
      return true;
    },

    findSession: async (workspaceId: WorkspaceId, sessionId: SessionId) => {
      const session = sessions.get(sessionId);
      // The workspace id is not a convenience filter: a session in another
      // workspace is not visible, which is what the row-level policy enforces.
      return session?.workspaceId === workspaceId ? session : undefined;
    },

    listSessions: async (workspaceId) =>
      [...sessions.values()]
        .filter((session) => session.workspaceId === workspaceId)
        .sort((left, right) =>
          left.createdAt === right.createdAt
            ? left.sessionId.localeCompare(right.sessionId)
            : left.createdAt.localeCompare(right.createdAt),
        ),

    closeSession: async (workspaceId, sessionId, at) => {
      const session = sessions.get(sessionId);
      if (session?.workspaceId !== workspaceId) {
        return undefined;
      }
      // Closing a closed session keeps the first closing time: the moment it
      // ended is a fact, and a retry does not re-date it.
      if (session.state === "closed") {
        return session;
      }
      const closed: StoredSession = { ...session, state: "closed", closedAt: at };
      sessions.set(sessionId, closed);
      return closed;
    },

    addParticipant: async (participant) => {
      const key = participantKey(participant.sessionId, participant.userId);
      const existing = participants.get(key);
      if (existing !== undefined && existing.removedAt === undefined) {
        return false;
      }
      // A removed row is reactivated in place: the unique constraint owns one
      // row per (session, user), so a re-add is an update, never a second row.
      participants.set(key, participant);
      return true;
    },

    findParticipant: async (workspaceId, sessionId, userId) => {
      const participant = participants.get(participantKey(sessionId, userId));
      return participant?.workspaceId === workspaceId ? participant : undefined;
    },

    listParticipants: async (workspaceId, sessionId) =>
      [...participants.values()]
        .filter(
          (participant) =>
            participant.workspaceId === workspaceId && participant.sessionId === sessionId,
        )
        .sort((left, right) =>
          left.joinedAt === right.joinedAt
            ? left.userId.localeCompare(right.userId)
            : left.joinedAt.localeCompare(right.joinedAt),
        ),

    removeParticipant: async (workspaceId, sessionId, userId, at) => {
      const key = participantKey(sessionId, userId);
      const participant = participants.get(key);
      if (participant?.workspaceId !== workspaceId || participant.removedAt !== undefined) {
        return;
      }
      participants.set(key, { ...participant, removedAt: at });
    },
  };
};

/** A `LanePort` backed by one map, plus the state tests assert against. */
export type MemoryLanePort = LanePort & {
  readonly lanes: Map<string, StoredLane>;
};

export const createMemoryLanePort = (): MemoryLanePort => {
  const lanes = new Map<string, StoredLane>();

  return {
    lanes,

    saveLane: async (lane) => {
      if (lanes.has(lane.laneId)) {
        return false;
      }
      lanes.set(lane.laneId, lane);
      return true;
    },

    attachLaneWorktree: async (workspaceId, laneId, metadata, _at) => {
      const lane = lanes.get(laneId);
      if (lane?.workspaceId !== workspaceId || lane.leftAt !== undefined) {
        return undefined;
      }
      if (lane.worktree !== undefined) {
        const same =
          lane.worktree.label === metadata.label &&
          lane.worktree.branch === metadata.branch &&
          lane.worktree.baseCommit === metadata.baseCommit &&
          lane.worktree.state === metadata.state;
        return same ? lane : "conflict";
      }
      const updated: StoredLane = { ...lane, worktree: metadata };
      lanes.set(laneId, updated);
      return updated;
    },

    findLane: async (workspaceId, laneId) => {
      const lane = lanes.get(laneId);
      return lane?.workspaceId === workspaceId ? lane : undefined;
    },

    listLanes: async (workspaceId, sessionId) =>
      [...lanes.values()]
        .filter((lane) => lane.workspaceId === workspaceId && lane.sessionId === sessionId)
        .sort((left, right) =>
          left.joinedAt === right.joinedAt
            ? left.laneId.localeCompare(right.laneId)
            : left.joinedAt.localeCompare(right.joinedAt),
        ),

    setLaneAgentStatus: async (workspaceId, laneId, status: LaneAgentStatus, _at) => {
      const lane = lanes.get(laneId);
      if (lane?.workspaceId !== workspaceId || lane.leftAt !== undefined) {
        return undefined;
      }
      const updated: StoredLane = { ...lane, agentStatus: status };
      lanes.set(laneId, updated);
      return updated;
    },

    markLaneLeft: async (workspaceId, laneId, at) => {
      const lane = lanes.get(laneId);
      if (lane?.workspaceId !== workspaceId) {
        return undefined;
      }
      if (lane.leftAt !== undefined) {
        return lane;
      }
      const left: StoredLane = { ...lane, leftAt: at };
      lanes.set(laneId, left);
      return left;
    },
  };
};
