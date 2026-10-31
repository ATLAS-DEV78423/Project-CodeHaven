import type { LaneId, SessionId, UserId, WorkspaceId } from "@codehaven/contracts";
import type { Pool } from "pg";
import type {
  ActivityAppendInput,
  ActivityAppendResult,
  ActivityPort,
  OutboxStatus,
  StoredActivityEvent,
  StoredOutboxEvent,
} from "../ports.ts";
import { inWorkspace } from "./postgres-context.ts";

/**
 * `ActivityPort` against `activity_events` and `outbox_events`.
 *
 * APPEND IS ONE TRANSACTION, AND THE LOCK IS WHY
 *
 * The memory adapter performs its dedupe, its two sequence decisions and both
 * writes with no `await` between them — that is its transaction. Here the same
 * atomicity has to be built, and one piece of it cannot come from a constraint:
 *
 * - `workspace_sequence` is `max + 1`. Under READ COMMITTED two concurrent
 *   appends read the same maximum and both try to insert it. The unique
 *   `(workspace_id, workspace_sequence)` would turn the loser into a 23505 with
 *   no useful answer, and a retry loop would burn a gap for every collision.
 *   So the append takes `pg_advisory_xact_lock` on the workspace first: one
 *   append at a time per workspace, released at commit. The lock is keyed on
 *   the workspace rather than the session because the sequence it protects is
 *   the workspace's.
 * - `session_sequence` is the producer's number and is CHECKED, not assigned
 *   (ADR-0004). It must be exactly one past that session's highest, so it needs
 *   the same read the allocation does — inside the same transaction, or two
 *   appends could both accept `n + 1` for one session.
 *
 * `hashtextextended` rather than `hashtext`: a 32-bit hash would make two
 * unrelated workspaces occasionally share a lock key, which is not incorrect —
 * just needlessly serial — and 64 bits makes it negligible. A collision is
 * never a correctness problem: the lock only ever makes appends wait.
 *
 * WHY THE DUPLICATE COMPARISON IS IN SQL
 *
 * A retry has to be told apart from a collision: the same event again is
 * idempotent success, the same id with different content is an attempt to
 * overwrite. The memory adapter compares `JSON.stringify(payload)`, and copying
 * that here would be wrong — `payload` is `jsonb`, which does not preserve key
 * order, so the round-tripped object stringifies differently from the one that
 * was written and EVERY retry would be reported as a collision. The comparison
 * therefore asks the store: `payload = $7::jsonb` is jsonb's own equality, and
 * `is not distinct from` handles the nullable session and its number.
 *
 * THE OUTBOX CLAIM, AND WHY IT IS ONE STATEMENT
 *
 * `append` writes the queue row; `claimPending` leases a batch; `markDelivered`,
 * `markFailed` and `markAbandoned` move it. The claim is a single `update … where
 * id in (select … for update skip locked)`, not a select followed by an update:
 * a split would let a second drain take the same rows in between, and the queue
 * would deliver an event twice. `skip locked` is inside the subquery because that
 * is where the rows are chosen — the outer update then cannot re-choose them, and
 * two drains take disjoint batches without blocking each other.
 *
 * The lease is a column, not a `'claimed'` status, because a status needs a
 * reaper to un-stick it and a consumer that died mid-delivery would hold the row
 * forever. `claimed_until` expires on its own (migration 0018).
 */

type EventRow = {
  readonly id: string;
  readonly workspace_id: string;
  readonly session_id: string | null;
  readonly lane_id: string | null;
  readonly actor_id: string;
  readonly type: string;
  readonly schema_version: number;
  readonly workspace_sequence: string;
  readonly session_sequence: string | null;
  readonly payload: unknown;
  readonly occurred_at: Date;
  readonly recorded_at: Date;
};

const EVENT_COLUMNS = `id, workspace_id, session_id, lane_id, actor_id, type, schema_version,
       workspace_sequence, session_sequence, payload, occurred_at, recorded_at`;

/**
 * `workspace_sequence` is `bigint`, which `pg` returns as a string to avoid
 * silently losing precision. Every value here is a sequence a client cursors
 * over, and JavaScript's safe range is far beyond any log a workspace will
 * write, so the conversion is explicit rather than implicit.
 */
const toStoredEvent = (row: EventRow): StoredActivityEvent => ({
  eventId: row.id,
  workspaceId: row.workspace_id as WorkspaceId,
  ...(row.session_id === null ? {} : { sessionId: row.session_id as SessionId }),
  ...(row.lane_id === null ? {} : { laneId: row.lane_id as LaneId }),
  actorId: row.actor_id as UserId,
  type: row.type,
  schemaVersion: row.schema_version,
  workspaceSequence: Number(row.workspace_sequence),
  ...(row.session_sequence === null ? {} : { sessionSequence: Number(row.session_sequence) }),
  payload: row.payload,
  occurredAt: row.occurred_at.toISOString(),
  recordedAt: row.recorded_at.toISOString(),
});

type OutboxRow = {
  readonly id: string;
  readonly workspace_id: string;
  readonly event_id: string;
  readonly status: OutboxStatus;
  readonly attempts: number;
  readonly available_at: Date;
  readonly delivered_at: Date | null;
  readonly last_error_code: string | null;
  readonly claimed_until: Date | null;
  readonly created_at: Date;
};

const OUTBOX_COLUMNS = `id, workspace_id, event_id, status, attempts, available_at, delivered_at,
       last_error_code, claimed_until, created_at`;

const toStoredOutboxEvent = (row: OutboxRow): StoredOutboxEvent => ({
  outboxId: row.id,
  workspaceId: row.workspace_id as WorkspaceId,
  eventId: row.event_id,
  status: row.status,
  attempts: row.attempts,
  availableAt: row.available_at.toISOString(),
  ...(row.delivered_at === null ? {} : { deliveredAt: row.delivered_at.toISOString() }),
  ...(row.last_error_code === null ? {} : { lastErrorCode: row.last_error_code }),
  ...(row.claimed_until === null ? {} : { claimedUntil: row.claimed_until.toISOString() }),
  createdAt: row.created_at.toISOString(),
});

export const createPostgresActivityPort = (options: {
  readonly pool: Pool;
  /** The store's clock for `recorded_at`; injected so a test can pin it. */
  readonly now: () => Date;
}): ActivityPort => {
  const { pool, now } = options;

  return {
    append: async (input: ActivityAppendInput): Promise<ActivityAppendResult> =>
      inWorkspace(pool, input.workspaceId, async (client): Promise<ActivityAppendResult> => {
        // Serialize appends per workspace before anything is read. See the file
        // header: the allocation below is a read-then-insert that no constraint
        // can arbitrate.
        await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
          input.workspaceId,
        ]);

        const existing = await client.query<EventRow & { same_event: boolean }>(
          `select ${EVENT_COLUMNS},
       (type = $2
        and actor_id = $3
        and session_id is not distinct from $4::uuid
        and session_sequence is not distinct from $5::bigint
        and occurred_at = $6::timestamptz
        and payload = $7::jsonb) as same_event
  from activity_events
 where id = $1`,
          [
            input.eventId,
            input.type,
            input.actorId,
            input.sessionId ?? null,
            input.sessionSequence ?? null,
            input.occurredAt,
            JSON.stringify(input.payload ?? {}),
          ],
        );
        const found = existing.rows[0];
        if (found !== undefined) {
          const event = toStoredEvent(found);
          return found.same_event
            ? { status: "duplicate", event }
            : { status: "event-id-reused", event };
        }

        // The producer's number, validated rather than assigned. A session-less
        // event may not claim one: the table's paired check refuses it, and
        // reporting it here means the caller gets a reason instead of a 23514.
        if (input.sessionId === undefined) {
          if (input.sessionSequence !== undefined) {
            return { status: "session-sequence", expected: 0 };
          }
        } else {
          const highest = await client.query<{ latest: string }>(
            `select coalesce(max(session_sequence), 0) as latest
     from activity_events
    where session_id = $1`,
            [input.sessionId],
          );
          const expected = Number(highest.rows[0]?.latest ?? 0) + 1;
          if (input.sessionSequence !== expected) {
            return { status: "session-sequence", expected };
          }
        }

        const latest = await client.query<{ latest: string }>(
          `select coalesce(max(workspace_sequence), 0) as latest
   from activity_events
  where workspace_id = $1`,
          [input.workspaceId],
        );
        const recordedAt = now().toISOString();

        const inserted = await client.query<EventRow>(
          `insert into activity_events (id, workspace_id, session_id, lane_id, actor_id, type, schema_version,
                               workspace_sequence, session_sequence, payload, occurred_at, recorded_at)
values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
returning ${EVENT_COLUMNS}`,
          [
            input.eventId,
            input.workspaceId,
            input.sessionId ?? null,
            input.laneId ?? null,
            input.actorId,
            input.type,
            input.schemaVersion,
            Number(latest.rows[0]?.latest ?? 0) + 1,
            input.sessionSequence ?? null,
            JSON.stringify(input.payload ?? {}),
            input.occurredAt,
            recordedAt,
          ],
        );
        const row = inserted.rows[0];
        if (row === undefined) {
          // Unreachable: an insert either returns its row or throws. Throwing
          // rather than returning a fifth status keeps the union honest.
          throw new Error("activity append inserted no row");
        }

        // Enqueued in the same transaction: an event without a queue row is
        // permanently undelivered, and there is no way to append without this.
        await client.query(
          `insert into outbox_events (id, workspace_id, event_id, status, attempts, available_at, created_at)
values ($1, $2, $3, 'pending', 0, $4, $4)`,
          [input.outboxId, input.workspaceId, input.eventId, recordedAt],
        );

        return { status: "appended", event: toStoredEvent(row) };
      }),

    findEvent: async (workspaceId, eventId) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<EventRow>(
          `select ${EVENT_COLUMNS} from activity_events where id = $1 and workspace_id = $2`,
          [eventId, workspaceId],
        ),
      );
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredEvent(row);
    },

    eventsAfter: async (workspaceId, afterSequence, limit) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<EventRow>(
          `select ${EVENT_COLUMNS}
   from activity_events
  where workspace_id = $1 and workspace_sequence > $2
  order by workspace_sequence
  limit $3`,
          [workspaceId, afterSequence, limit],
        ),
      );
      return result.rows.map(toStoredEvent);
    },

    latestSequence: async (workspaceId) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<{ latest: string }>(
          `select coalesce(max(workspace_sequence), 0) as latest
   from activity_events
  where workspace_id = $1`,
          [workspaceId],
        ),
      );
      return Number(result.rows[0]?.latest ?? 0);
    },

    latestSessionSequence: async (workspaceId, sessionId) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<{ latest: string }>(
          `select coalesce(max(session_sequence), 0) as latest
   from activity_events
  where workspace_id = $1 and session_id = $2`,
          [workspaceId, sessionId],
        ),
      );
      return Number(result.rows[0]?.latest ?? 0);
    },

    listOutbox: async (workspaceId, filter) => {
      const status = filter?.status;
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<OutboxRow>(
          `select ${OUTBOX_COLUMNS}
   from outbox_events
  where workspace_id = $1
    and ($2::text is null or status = $2::text)
  order by available_at, id`,
          [workspaceId, status ?? null],
        ),
      );
      return result.rows.map(toStoredOutboxEvent);
    },

    markDelivered: async (workspaceId, outboxId, at) => {
      // `status <> 'delivered'` keeps it idempotent: a second delivery of the
      // same row changes nothing and reports `false`, so a drain that retried
      // after a dropped response learns it already succeeded. The lease is
      // cleared with the status: a finished row must not carry one.
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<{ id: string }>(
          `update outbox_events
   set status = 'delivered', delivered_at = $3, claimed_until = null
 where workspace_id = $1 and id = $2 and status <> 'delivered'
 returning id`,
          [workspaceId, outboxId, at],
        ),
      );
      return result.rowCount === 1;
    },

    markFailed: async (workspaceId, outboxId, errorCode, availableAt) => {
      // A delivered row is refused rather than moved. The table's
      // `(status = 'delivered') = (delivered_at is not null)` check makes a
      // "failed" row that still carries a delivery stamp unwritable, and it is
      // right to: an event that was delivered and then failed is a second
      // delivery, not a retry.
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<{ id: string }>(
          `update outbox_events
   set status = 'failed',
       attempts = attempts + 1,
       last_error_code = $3,
       available_at = $4,
       claimed_until = null
 where workspace_id = $1 and id = $2 and status <> 'delivered'
 returning id`,
          [workspaceId, outboxId, errorCode, availableAt],
        ),
      );
      return result.rowCount === 1;
    },

    claimPending: async (workspaceId, limit, leaseUntil) => {
      // One statement, so the choice and the lease are atomic: a select followed
      // by an update would let a second drain take the same rows in between.
      // `for update skip locked` is inside the subquery because that is where
      // the rows are chosen; the outer update then cannot re-choose them.
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<OutboxRow>(
          `update outbox_events
              set claimed_until = $3
            where id in (
              select id
                from outbox_events
               where workspace_id = $1
                 and status in ('pending', 'failed')
                 and available_at <= now()
                 and (claimed_until is null or claimed_until <= now())
               order by available_at, id
               limit $2
                 for update skip locked
            )
          returning ${OUTBOX_COLUMNS}`,
          [workspaceId, limit, leaseUntil],
        ),
      );
      return result.rows.map(toStoredOutboxEvent);
    },

    markAbandoned: async (workspaceId, outboxId, errorCode) => {
      // Terminal, and the lease goes with it: a row nobody may claim again has
      // no business holding one. `status <> 'delivered'` because an abandoned
      // row keeps `delivered_at` null — the table's paired check would refuse
      // the write anyway, and reporting `false` is the honest answer.
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<{ id: string }>(
          `update outbox_events
              set status = 'abandoned',
                  attempts = attempts + 1,
                  last_error_code = $3,
                  claimed_until = null
            where workspace_id = $1 and id = $2 and status <> 'delivered'
          returning id`,
          [workspaceId, outboxId, errorCode],
        ),
      );
      return result.rowCount === 1;
    },
  };
};
