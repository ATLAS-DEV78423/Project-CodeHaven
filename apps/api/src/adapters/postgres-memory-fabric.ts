import type {
  ConflictSetId,
  MemoryActorRef,
  MemoryAnchor,
  MemoryEvent,
  MemoryId,
  MemoryItem,
  MemorySourceRef,
  SessionId,
  WorkspaceId,
} from "@codehaven/contracts";
import { memoryEventSchema } from "@codehaven/contracts";
import type { Pool, PoolClient } from "pg";
import { appendToLog } from "../memory-log.ts";
import type {
  MemoryAppendResult,
  MemoryPort,
  MemoryStoreRejection,
} from "../ports.ts";
import { inWorkspace } from "./postgres-context.ts";

/**
 * `MemoryPort` against migration 0013.
 *
 * THE CACHE IS REBUILT, NEVER PATCHED
 *
 * `memory_items` and `memory_anchors` are a materialisation of the event log, and
 * the one rule that keeps them honest is here: every append replays the whole
 * workspace log through `createMemoryProjection` and replaces the cache with the
 * result, inside the appending transaction. There is no incremental update path,
 * so there is no second implementation of the projection to drift from the first
 * — the cache cannot disagree with the log, because the only thing that writes it
 * is the domain function that also answers "what does this log mean".
 *
 * The cost is O(n) per append. That is a deliberate trade: a workspace's memory is
 * tens to hundreds of events, the replay is pure arithmetic over them, and the
 * alternative — a SQL reimplementation of a 490-line projection — would need its
 * own equivalence proof, which is the thing this design exists to avoid.
 *
 * WHY THE SEQUENCE IS ASSIGNED UNDER AN ADVISORY LOCK
 *
 * The projection refuses a gap, so the numbering is load-bearing. `max + 1` is
 * only safe if no other writer can insert between the read and the insert, and the
 * workspace's advisory lock is what makes that true. It is the same lock the
 * activity log takes, which is not a coincidence: one writer per workspace at a
 * time is the property both logs need.
 *
 * WHY A DUPLICATE IS COMPARED WITHOUT THE SEQUENCE
 *
 * An honest retry after a timeout carries the same event id and the same content,
 * but the store may have moved on: if another event landed in between, the retry's
 * assigned sequence differs from the stored one. Comparing the stored event to the
 * draft including the sequence would call that retry a reuse of the id and refuse
 * it — turning the one case idempotency exists for into an error. So the identity
 * compared is everything except where the event sits in the log, and `occurredAt`
 * is compared as an instant rather than as a string, because two spellings of one
 * instant are one instant.
 */

/** A row of the log, as Postgres returns it. */
type EventRow = {
  readonly id: string;
  readonly session_id: string | null;
  readonly sequence: number;
  readonly type: string;
  readonly schema_version: number;
  readonly actor_id: string;
  readonly idempotency_key: string;
  readonly occurred_at: Date;
  readonly payload: unknown;
};

/** A row of the materialised projection. */
type ItemRow = {
  readonly id: string;
  readonly session_id: string | null;
  readonly scope: MemoryItem["scope"];
  readonly kind: MemoryItem["kind"];
  readonly statement: string;
  readonly status: MemoryItem["status"];
  readonly confidence: number;
  readonly author: MemoryActorRef;
  readonly proposed_by: MemoryActorRef | null;
  readonly source_refs: readonly MemorySourceRef[];
  readonly supersedes_memory_id: string | null;
  readonly conflict_set_id: string | null;
  readonly created_at: Date;
  readonly updated_at: Date;
};

/** A row of the anchor table. */
type AnchorRow = {
  readonly memory_id: string;
  readonly ordinal: number;
  readonly anchor: MemoryAnchor;
};

/**
 * A refusal raised inside the transaction, so the rollback is automatic.
 *
 * The store does not decide what is legal; it asks the projection and carries the
 * answer out. This type is how that answer survives the transaction boundary
 * without becoming a swallowed exception.
 */
class MemoryStoreError extends Error {
  readonly code: MemoryStoreRejection;

  constructor(code: MemoryStoreRejection, message: string) {
    super(message);
    this.name = "MemoryStoreError";
    this.code = code;
  }
}

const EVENT_COLUMNS = `id, session_id, sequence, type, schema_version, actor_id, idempotency_key, occurred_at, payload`;

/**
 * The event, rebuilt from its row and validated.
 *
 * Parsing on the way out is not redundant with parsing on the way in: it is the
 * one place that catches a row a migration or a manual edit made unreadable,
 * and it fails loudly instead of projecting a half-event.
 */
const toEvent = (row: EventRow, workspaceId: WorkspaceId): MemoryEvent =>
  memoryEventSchema.parse({
    eventId: row.id,
    workspaceId,
    ...(row.session_id === null ? {} : { sessionId: row.session_id }),
    sequence: row.sequence,
    type: row.type,
    schemaVersion: row.schema_version,
    actorId: row.actor_id,
    idempotencyKey: row.idempotency_key,
    occurredAt: row.occurred_at.toISOString(),
    payload: row.payload,
  });

/** Every event in the workspace, in the order the projection requires. */
const readEvents = async (client: PoolClient, workspaceId: WorkspaceId): Promise<MemoryEvent[]> => {
  const result = await client.query<EventRow>(
    `select ${EVENT_COLUMNS} from memory_events where workspace_id = $1 order by sequence asc`,
    [workspaceId],
  );
  return result.rows.map((row) => toEvent(row, workspaceId));
};

/**
 * Replace the materialised projection with the items the log produces.
 *
 * A delete and an insert rather than a diff: a diff is an incremental
 * implementation of the projection by another name, which is exactly what this
 * design refuses to have.
 */
const replaceProjection = async (
  client: PoolClient,
  workspaceId: WorkspaceId,
  items: readonly MemoryItem[],
  nextId: () => string,
): Promise<void> => {
  await client.query("delete from memory_items where workspace_id = $1", [workspaceId]);

  for (const item of items) {
    await client.query(
      `insert into memory_items (id, workspace_id, session_id, scope, kind, statement, status,
                                 confidence, author, proposed_by, source_refs, supersedes_memory_id,
                                 conflict_set_id, created_at, updated_at)
values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        item.id,
        workspaceId,
        item.sessionId ?? null,
        item.scope,
        item.kind,
        item.statement,
        item.status,
        item.confidence,
        JSON.stringify(item.author),
        item.proposedBy === undefined ? null : JSON.stringify(item.proposedBy),
        JSON.stringify(item.sourceRefs),
        item.supersedesMemoryId ?? null,
        item.conflictSetId ?? null,
        item.createdAt,
        item.updatedAt,
      ],
    );

    for (const [ordinal, anchor] of item.anchors.entries()) {
      const isRepositoryPlace = anchor.kind === "file" || anchor.kind === "symbol";
      await client.query(
        `insert into memory_anchors (id, workspace_id, memory_id, ordinal, kind, path, content_hash, anchor)
values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          nextId(),
          workspaceId,
          item.id,
          ordinal,
          anchor.kind,
          isRepositoryPlace ? anchor.path : null,
          isRepositoryPlace ? anchor.contentHash : null,
          JSON.stringify(anchor),
        ],
      );
    }
  }
};

const toItem = (
  row: ItemRow,
  workspaceId: WorkspaceId,
  anchors: readonly MemoryAnchor[],
): MemoryItem => ({
  id: row.id as MemoryId,
  schemaVersion: 1,
  workspaceId,
  ...(row.session_id === null ? {} : { sessionId: row.session_id as SessionId }),
  scope: row.scope,
  kind: row.kind,
  statement: row.statement,
  status: row.status,
  confidence: row.confidence,
  author: row.author,
  ...(row.proposed_by === null ? {} : { proposedBy: row.proposed_by }),
  sourceRefs: [...row.source_refs],
  anchors: [...anchors],
  ...(row.supersedes_memory_id === null
    ? {}
    : { supersedesMemoryId: row.supersedes_memory_id as MemoryId }),
  ...(row.conflict_set_id === null ? {} : { conflictSetId: row.conflict_set_id as ConflictSetId }),
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

export const createPostgresMemoryPort = (options: {
  readonly pool: Pool;
  /** The anchor rows' ids — the one id the port's types do not carry. */
  readonly nextId: () => string;
}): MemoryPort => {
  const { pool, nextId } = options;

  return {
    append: async (draft) => {
      try {
        return await inWorkspace(pool, draft.workspaceId, async (client) => {
          // One writer per workspace: the sequence and the rebuild both assume it.
          await client.query("select pg_advisory_xact_lock(hashtextextended($1::text, 0))", [
            draft.workspaceId,
          ]);

          const events = await readEvents(client, draft.workspaceId);
          // The rules — duplicate, sequence, contract, projection — live in one
          // function shared with the in-memory double, so a route test and this
          // adapter cannot disagree about what an append means.
          const outcome = appendToLog(events, draft);
          if (outcome.status === "rejected") {
            throw new MemoryStoreError(outcome.code, outcome.message);
          }
          if (outcome.status === "duplicate") {
            return {
              status: "duplicate",
              sequence: outcome.sequence,
            } satisfies MemoryAppendResult;
          }

          const appended = outcome.events.at(-1);
          if (appended === undefined) {
            // Unreachable: an append that is not a duplicate added one event.
            throw new Error("the append produced no event");
          }

          await client.query(
            `insert into memory_events (id, workspace_id, session_id, sequence, type, schema_version,
                                        actor_id, idempotency_key, occurred_at, payload)
values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              appended.eventId,
              draft.workspaceId,
              appended.sessionId ?? null,
              appended.sequence,
              appended.type,
              appended.schemaVersion,
              appended.actorId,
              appended.idempotencyKey,
              appended.occurredAt,
              JSON.stringify(appended.payload),
            ],
          );

          await replaceProjection(client, draft.workspaceId, outcome.items, nextId);
          return { status: "appended", sequence: outcome.sequence } satisfies MemoryAppendResult;
        });
      } catch (error) {
        if (error instanceof MemoryStoreError) {
          return { status: "rejected", code: error.code, message: error.message };
        }
        throw error;
      }
    },

    events: async (workspaceId) =>
      inWorkspace(pool, workspaceId, (client) => readEvents(client, workspaceId)),

    items: async (workspaceId) =>
      inWorkspace(pool, workspaceId, async (client) => {
        const items = await client.query<ItemRow>(
          `select id, session_id, scope, kind, statement, status, confidence, author, proposed_by,
                  source_refs, supersedes_memory_id, conflict_set_id, created_at, updated_at
             from memory_items where workspace_id = $1 order by id asc`,
          [workspaceId],
        );
        const anchors = await client.query<AnchorRow>(
          `select memory_id, ordinal, anchor from memory_anchors
            where workspace_id = $1 order by memory_id asc, ordinal asc`,
          [workspaceId],
        );

        const byMemory = new Map<string, MemoryAnchor[]>();
        for (const row of anchors.rows) {
          const list = byMemory.get(row.memory_id) ?? [];
          list.push(row.anchor);
          byMemory.set(row.memory_id, list);
        }

        return items.rows.map((row) => toItem(row, workspaceId, byMemory.get(row.id) ?? []));
      }),
  };
};
