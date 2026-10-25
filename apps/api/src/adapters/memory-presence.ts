import type { SessionId, WorkspaceId } from "@codehaven/contracts";
import type { PresencePort, StoredPresence } from "../ports.ts";

/**
 * The in-memory reference implementation of `PresencePort`.
 *
 * Same role as the other memory adapters, with one property worth stating: the
 * map is keyed the same way the table's two unique indexes key it — by
 * (workspace, user, session-or-none) — so a heartbeat overwrites rather than
 * accumulating. A memory adapter that appended would make the memory tests
 * disagree with the Postgres ones about how many leases a person has, which is
 * the sort of drift this file exists to prevent.
 *
 * Expiry is a filter, exactly as it is in SQL: nothing here deletes, and a
 * reader passes its own clock.
 */

const leaseKey = (lease: {
  readonly workspaceId: WorkspaceId;
  readonly userId: string;
  readonly sessionId?: SessionId;
}): string => `${lease.workspaceId}:${lease.userId}:${lease.sessionId ?? ""}`;

/** A `PresencePort` backed by one map, plus the state tests assert against. */
export type MemoryPresencePort = PresencePort & {
  readonly leases: Map<string, StoredPresence>;
};

export const createMemoryPresencePort = (): MemoryPresencePort => {
  const leases = new Map<string, StoredPresence>();

  return {
    leases,

    touch: async (lease) => {
      leases.set(leaseKey(lease), lease);
      return lease;
    },

    list: async (workspaceId, options) => {
      const at = Date.parse(options.at);
      return (
        [...leases.values()]
          .filter((lease) => lease.workspaceId === workspaceId)
          .filter(
            (lease) => options.sessionId === undefined || lease.sessionId === options.sessionId,
          )
          // `>` rather than `>=`: a lease that expires exactly now has expired.
          .filter((lease) => Date.parse(lease.expiresAt) > at)
          .sort((left, right) =>
            left.seenAt === right.seenAt
              ? left.userId.localeCompare(right.userId)
              : right.seenAt.localeCompare(left.seenAt),
          )
          .slice(0, options.limit)
      );
    },
  };
};
