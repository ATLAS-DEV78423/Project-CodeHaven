import type { NotificationPort, StoredNotification } from "../ports.ts";

/**
 * The in-memory reference implementation of `NotificationPort`.
 *
 * Same role as the other memory adapters: it is the executable port contract
 * the service tests run against and the behaviour the Postgres adapter is
 * measured against. Three decisions must match the table:
 *
 * - **One row per `(recipientId, eventId)`.** A retry after a crash between the
 *   write and the queue mark is a no-op that reports `"duplicate"`. This is the
 *   unique constraint 0018 adds, reproduced — a test that passes here and fails
 *   there is a missing constraint, not a different implementation.
 * - **A read keeps the first timestamp.** A second acknowledgement does not
 *   re-date the moment someone saw it, matching `set read_at = coalesce(read_at,
 *   $4)`.
 * - **A read names a workspace.** The table's select policy is the recipient
 *   predicate alone, so a lookup by recipient would work — but the route names a
 *   workspace and a row outside it must be `not_found`, not a row to act on.
 *
 * No clock is injected. Every timestamp this port stores is an argument —
 * `createdAt` from the drain, `at` from the acknowledgement — so the adapter has
 * nothing of its own to read, and a caller cannot backdate a row by passing a
 * time to a constructor.
 */

/** A `NotificationPort` backed by one array, which the tests assert against. */
export type MemoryNotificationPort = NotificationPort & {
  readonly rows: readonly StoredNotification[];
};

export const createMemoryNotificationPort = (): MemoryNotificationPort => {
  const rows: StoredNotification[] = [];

  /** The newest first, then by id — the order 0018's recipient index produces. */
  const newestFirst = (left: StoredNotification, right: StoredNotification): number => {
    const delta = Date.parse(right.createdAt) - Date.parse(left.createdAt);
    return delta === 0 ? right.notificationId.localeCompare(left.notificationId) : delta;
  };

  return {
    rows,

    append: async (input) => {
      const seen = rows.some(
        (row) => row.recipientId === input.recipientId && row.eventId === input.eventId,
      );
      if (seen) {
        return "duplicate";
      }
      rows.push({
        notificationId: input.notificationId,
        workspaceId: input.workspaceId,
        recipientId: input.recipientId,
        kind: input.kind,
        eventId: input.eventId,
        subjectId: input.subjectId,
        createdAt: input.createdAt,
      });
      return "written";
    },

    listForRecipient: async (workspaceId, recipientId, limit) =>
      rows
        .filter((row) => row.workspaceId === workspaceId && row.recipientId === recipientId)
        .slice()
        .sort(newestFirst)
        .slice(0, limit),

    findForRecipient: async (workspaceId, recipientId, notificationId) =>
      rows.find(
        (row) =>
          row.workspaceId === workspaceId &&
          row.recipientId === recipientId &&
          row.notificationId === notificationId,
      ),

    markRead: async (workspaceId, recipientId, notificationId, at) => {
      const index = rows.findIndex(
        (row) =>
          row.workspaceId === workspaceId &&
          row.recipientId === recipientId &&
          row.notificationId === notificationId,
      );
      if (index < 0) {
        return false;
      }
      const current = rows[index] as StoredNotification;
      // `coalesce(read_at, $4)`: the first read is the fact. A refresh that
      // moved the timestamp would make it a last-seen field wearing a read
      // field's name.
      if (current.readAt === undefined) {
        rows[index] = { ...current, readAt: at };
      }
      return true;
    },
  };
};
