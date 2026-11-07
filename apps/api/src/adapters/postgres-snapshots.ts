import type {
  DeviceId,
  LaneId,
  SessionId,
  SnapshotId,
  SnapshotMetadata,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import type { Pool, PoolClient } from "pg";
import type {
  SnapshotApplyRecordResult,
  SnapshotPort,
  SnapshotResolveResult,
  SnapshotReviewResult,
  SnapshotStoreResult,
} from "../ports.ts";
import { sameSnapshotPublication } from "../snapshots.ts";
import { inWorkspace } from "./postgres-context.ts";

/**
 * `SnapshotPort` against migration 0016.
 *
 * THE TRANSITIONS ARE THE WHERE CLAUSE
 *
 * `review` matches `state = 'published'` and `recordApply` matches
 * `state = 'reviewed'`. The database serializes the two writers; the loser sees
 * zero rows and then reads the row back to name why — `already_reviewed` (a
 * different reviewer) or `duplicate` (the same reviewer), `not_reviewed`,
 * `already_applied` (a different target or result) or `duplicate` (the same
 * both). A row whose `session_id` is not the caller's is out of scope and the
 * answer is `undefined`, not a conflict. That read is not a second decision:
 * the update already decided, and the read explains it. The reviewed and
 * applied columns are read because they are the evidence the transition
 * stamped: `reviewed_by`, `applied_lane_id` and `applied_result` are how this
 * adapter distinguishes a retry from a conflict, and they travel on the wire
 * so a reader can tell "applied to my lane" from "applied to someone else's".
 *
 * WHY THE PUBLISH READS BEFORE IT WRITES
 *
 * The idempotency key is unique per lane and the id is the primary key. The
 * pre-read turns a lost response into `duplicate` without an exception path;
 * the key is checked before the id so a row found by id but not by key is
 * `snapshot_id_reused`, not a key conflict. The insert then uses
 * `on conflict do nothing`: a race (two concurrent first deliveries, or an id
 * held by a row this tenant's policy cannot see) returns no row, and the
 * re-read by key names the outcome. Nothing here is a 500 a client can trigger.
 */
type SnapshotRow = {
  readonly id: string;
  readonly workspace_id: string;
  readonly session_id: string;
  readonly lane_id: string;
  readonly base_commit: string;
  readonly commit_sha: string;
  readonly tree_sha: string;
  readonly ref: string;
  readonly author_id: string;
  readonly device_id: string;
  readonly idempotency_key: string;
  readonly state: SnapshotMetadata["state"];
  readonly created_at: Date;
  readonly reviewed_by: string | null;
  readonly applied_lane_id: string | null;
  readonly applied_result: string | null;
  readonly resolved_at: Date | null;
};

const COLUMNS = `id, workspace_id, session_id, lane_id, base_commit, commit_sha, tree_sha,
  ref, author_id, device_id, idempotency_key, state, created_at,
  reviewed_by, applied_lane_id, applied_result, resolved_at`;

const toMetadata = (row: SnapshotRow): SnapshotMetadata => ({
  snapshotId: row.id as SnapshotId,
  workspaceId: row.workspace_id as WorkspaceId,
  sessionId: row.session_id as SessionId,
  laneId: row.lane_id as LaneId,
  baseCommit: row.base_commit,
  commit: row.commit_sha,
  tree: row.tree_sha,
  ref: row.ref,
  authorId: row.author_id as UserId,
  deviceId: row.device_id as DeviceId,
  idempotencyKey: row.idempotency_key,
  createdAt: row.created_at.toISOString(),
  state: row.state,
  // The columns were always selected; they were dropped here. `?? null` because
  // `pg` answers an absent column as `null` and a missing row as `undefined`,
  // and the wire has exactly one spelling for "no reviewer".
  reviewedBy: (row.reviewed_by as UserId | null) ?? null,
  appliedLaneId: (row.applied_lane_id as LaneId | null) ?? null,
  appliedResult: (row.applied_result as "ok" | "conflicted" | null) ?? null,
  resolvedAt: row.resolved_at?.toISOString() ?? null,
});

/**
 * One row by its id, within the tenant. Deliberately NOT lane-scoped: `id` is
 * the primary key, so a publish that reuses an id owned by another lane in this
 * workspace must see that row to answer `snapshot_id_reused`. A row in another
 * tenant stays hidden by the policy, and the insert's `on conflict do nothing`
 * names that case.
 */
const readRowById = async (
  client: PoolClient,
  scope: { readonly workspaceId: WorkspaceId; readonly snapshotId: string },
): Promise<SnapshotRow | undefined> => {
  const result = await client.query<SnapshotRow>(
    `select ${COLUMNS} from snapshots
      where workspace_id = $1 and id = $2`,
    [scope.workspaceId, scope.snapshotId],
  );
  return result.rows[0];
};

const readRowByKey = async (
  client: PoolClient,
  scope: {
    readonly workspaceId: WorkspaceId;
    readonly laneId: LaneId;
    readonly idempotencyKey: string;
  },
): Promise<SnapshotRow | undefined> => {
  const result = await client.query<SnapshotRow>(
    `select ${COLUMNS} from snapshots
      where workspace_id = $1 and lane_id = $2 and idempotency_key = $3`,
    [scope.workspaceId, scope.laneId, scope.idempotencyKey],
  );
  return result.rows[0];
};

/** One row in one lane: what `find`, `review` and `recordApply` address. */
const readRow = async (
  client: PoolClient,
  scope: {
    readonly workspaceId: WorkspaceId;
    readonly laneId: LaneId;
    readonly snapshotId: string;
  },
): Promise<SnapshotRow | undefined> => {
  const result = await client.query<SnapshotRow>(
    `select ${COLUMNS} from snapshots
      where workspace_id = $1 and lane_id = $2 and id = $3`,
    [scope.workspaceId, scope.laneId, scope.snapshotId],
  );
  return result.rows[0];
};

const readOne = async (
  client: PoolClient,
  scope: {
    readonly workspaceId: WorkspaceId;
    readonly laneId: LaneId;
    readonly snapshotId: string;
  },
): Promise<SnapshotMetadata | undefined> => {
  const row = await readRow(client, scope);
  return row === undefined ? undefined : toMetadata(row);
};

export const createPostgresSnapshotPort = (pool: Pool): SnapshotPort => ({
  publish: (input) =>
    inWorkspace(pool, input.metadata.workspaceId, async (client): Promise<SnapshotStoreResult> => {
      // A publish is a record of work already committed, not a live event: the
      // lane must exist in this workspace and session, and a lane that has
      // left is not refused here (`laneInScope` in the memory adapter reads the
      // same way, and the contract's publish conflicts have no `lane_left`).
      const lane = await client.query<{ id: string }>(
        "select id from lanes where id = $1 and workspace_id = $2 and session_id = $3",
        [input.metadata.laneId, input.metadata.workspaceId, input.metadata.sessionId],
      );
      if (lane.rows[0] === undefined) {
        return undefined;
      }

      const { metadata } = input;
      // The key is read before the id: a retry carries the same id AND the same
      // key, so the key is what identifies the publication. A row found by key
      // whose content differs is a reused key, not a second publication. The
      // stored row may have moved on to `reviewed` or `applied`; the comparison
      // ignores `state` because the publication it describes did not change.
      const byKey = await readRowByKey(client, metadata);
      if (byKey !== undefined) {
        return sameSnapshotPublication(toMetadata(byKey), metadata)
          ? { status: "duplicate", snapshot: toMetadata(byKey) }
          : { status: "conflict", reason: "idempotency_key_reused" };
      }
      if ((await readRowById(client, metadata)) !== undefined) {
        return { status: "conflict", reason: "snapshot_id_reused" };
      }

      // `on conflict do nothing` instead of catching 23505: the id is the
      // primary key and is unique across tenants, but another tenant's row is
      // invisible here, so an error's constraint name could not be trusted.
      // Zero rows means either the id is held by an invisible row, or a
      // concurrent first delivery under this key won; the re-read by key
      // separates the two without an exception path.
      const inserted = await client.query<SnapshotRow>(
        `insert into snapshots
           (id, workspace_id, session_id, lane_id, base_commit, commit_sha, tree_sha,
            ref, author_id, device_id, idempotency_key, state, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'published', $12)
         on conflict do nothing
         returning ${COLUMNS}`,
        [
          metadata.snapshotId,
          metadata.workspaceId,
          metadata.sessionId,
          metadata.laneId,
          metadata.baseCommit,
          metadata.commit,
          metadata.tree,
          metadata.ref,
          metadata.authorId,
          metadata.deviceId,
          metadata.idempotencyKey,
          metadata.createdAt,
        ],
      );
      const row = inserted.rows[0];
      if (row !== undefined) {
        return { status: "stored", snapshot: toMetadata(row) };
      }
      const raced = await readRowByKey(client, metadata);
      if (raced === undefined) {
        return { status: "conflict", reason: "snapshot_id_reused" };
      }
      return sameSnapshotPublication(toMetadata(raced), metadata)
        ? { status: "duplicate", snapshot: toMetadata(raced) }
        : { status: "conflict", reason: "idempotency_key_reused" };
    }),

  find: (input) =>
    inWorkspace(pool, input.workspaceId, (client) =>
      readOne(client, {
        workspaceId: input.workspaceId,
        laneId: input.laneId,
        snapshotId: input.snapshotId,
      }),
    ),

  list: (input) =>
    inWorkspace(pool, input.workspaceId, async (client) => {
      const result = await client.query<SnapshotRow>(
        `select ${COLUMNS} from snapshots
          where workspace_id = $1 and lane_id = $2
          order by created_at desc, id desc
          limit $3`,
        [input.workspaceId, input.laneId, input.limit],
      );
      return result.rows.map(toMetadata);
    }),

  review: (input) =>
    inWorkspace(pool, input.workspaceId, async (client): Promise<SnapshotReviewResult> => {
      const updated = await client.query<SnapshotRow>(
        `update snapshots
            set state = 'reviewed', reviewed_at = now(), reviewed_by = $4
          where workspace_id = $1 and lane_id = $2 and id = $3 and state = 'published'
            and session_id = $5
          returning ${COLUMNS}`,
        [input.workspaceId, input.laneId, input.snapshotId, input.reviewerId, input.sessionId],
      );
      const row = updated.rows[0];
      if (row !== undefined) {
        return { status: "reviewed", snapshot: toMetadata(row) };
      }
      const current = await readRow(client, {
        workspaceId: input.workspaceId,
        laneId: input.laneId,
        snapshotId: input.snapshotId,
      });
      if (current === undefined || current.session_id !== input.sessionId) {
        return undefined;
      }
      if (current.state === "reviewed") {
        // The equal-reviewer retry only reaches this branch after a concurrent
        // first review won; `reviewed_by` is the evidence the UPDATE stamped.
        return current.reviewed_by === input.reviewerId
          ? { status: "duplicate", snapshot: toMetadata(current) }
          : { status: "conflict", reason: "already_reviewed" };
      }
      return { status: "conflict", reason: "not_published" };
    }),

  recordApply: (input) =>
    inWorkspace(pool, input.workspaceId, async (client): Promise<SnapshotApplyRecordResult> => {
      const applied = await client.query<SnapshotRow>(
        `update snapshots
            set state = case when $5 = 'ok' then 'applied' else 'conflicted' end,
                applied_at = now(), applied_lane_id = $6, applied_result = $5
          where workspace_id = $1 and session_id = $4 and lane_id = $2 and id = $3
            and state = 'reviewed'
          returning ${COLUMNS}`,
        [
          input.workspaceId,
          input.sourceLaneId,
          input.snapshotId,
          input.sessionId,
          input.resultCode,
          input.targetLaneId,
        ],
      );
      const row = applied.rows[0];
      if (row !== undefined) {
        return { status: "recorded", snapshot: toMetadata(row) };
      }
      const current = await readRow(client, {
        workspaceId: input.workspaceId,
        laneId: input.sourceLaneId,
        snapshotId: input.snapshotId,
      });
      if (current === undefined || current.session_id !== input.sessionId) {
        return undefined;
      }
      if (current.state === "applied" || current.state === "conflicted") {
        // Same target and same result is the retry; anything else is a second
        // apply of a snapshot that already has one. The two columns are the
        // memory adapter's `applications` map, read from the table.
        return current.applied_lane_id === input.targetLaneId &&
          current.applied_result === input.resultCode
          ? { status: "duplicate", snapshot: toMetadata(current) }
          : { status: "conflict", reason: "already_applied" };
      }
      return { status: "conflict", reason: "not_reviewed" };
    }),

  resolve: (input) =>
    inWorkspace(pool, input.workspaceId, async (client): Promise<SnapshotResolveResult> => {
      const resolved = await client.query<SnapshotRow>(
        `update snapshots
            set resolved_at = now()
          where workspace_id = $1 and session_id = $4 and lane_id = $2 and id = $3
            and state = 'conflicted'
            and applied_lane_id = $5
            and resolved_at is null
          returning ${COLUMNS}`,
        [
          input.workspaceId,
          input.sourceLaneId,
          input.snapshotId,
          input.sessionId,
          input.targetLaneId,
        ],
      );
      const row = resolved.rows[0];
      if (row !== undefined) {
        return { status: "resolved", snapshot: toMetadata(row) };
      }
      const current = await readRow(client, {
        workspaceId: input.workspaceId,
        laneId: input.sourceLaneId,
        snapshotId: input.snapshotId,
      });
      if (current === undefined || current.session_id !== input.sessionId) {
        return undefined;
      }
      // A resolution by the lane that owns the conflict is the retry; the same
      // snapshot resolved by a *different* lane is a conflict, not a duplicate,
      // because only the lane the merge landed in can settle it.
      if (current.state === "conflicted" && current.resolved_at !== null) {
        return current.applied_lane_id === input.targetLaneId
          ? { status: "duplicate", snapshot: toMetadata(current) }
          : { status: "conflict", reason: "already_applied" };
      }
      return { status: "conflict", reason: "not_conflicted" };
    }),
});
