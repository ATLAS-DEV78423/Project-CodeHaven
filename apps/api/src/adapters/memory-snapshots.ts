import type {
  LaneId,
  SessionId,
  SnapshotId,
  SnapshotMetadata,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import type {
  SnapshotApplyRecordInput,
  SnapshotApplyRecordResult,
  SnapshotPort,
  SnapshotResolveInput,
  SnapshotResolveResult,
  SnapshotReviewResult,
  SnapshotStoreResult,
} from "../ports.ts";
import { sameSnapshotPublication } from "../snapshots.ts";
import type { MemoryLanePort } from "./memory-sessions.ts";

/**
 * The in-memory reference implementation of `SnapshotPort`.
 *
 * Same role as the other memory adapters: it is the executable port contract the
 * service tests run against and the behaviour the Postgres adapter is measured
 * against. Four decisions must match the table:
 *
 * - **One row per `(lane, idempotencyKey)`.** A retry returns the stored row; a
 *   different publication under the same key is `idempotency_key_reused`.
 * - **`snapshotId` is the primary key.** An id already held by any row — in any
 *   lane — is `snapshot_id_reused`, not a second row.
 * - **Transitions are conditional.** `review` matches only `published`, and
 *   `recordApply` only `reviewed`; a lost race is reported as the state the row
 *   is actually in.
 * - **The lane scope is read from the lane store.** An absent lane, or one from
 *   another workspace or session, is `undefined`, not an empty page. The
 *   transitions also require the stored row's own `sessionId`: a row in another
 *   session of the same workspace is out of scope, and a review naming that
 *   session is `undefined` rather than a conflict.
 */
export type MemorySnapshotPort = SnapshotPort & {
  readonly rows: readonly SnapshotMetadata[];
};

export const createMemorySnapshotPort = (options: {
  readonly lanes: MemoryLanePort;
  /**
   * Stamps `resolvedAt` on a conflict the person settled.
   *
   * This adapter carries no `reviewed_at`/`applied_at` because the wire metadata
   * has no such fields — but `resolvedAt` is on the wire, so a resolution needs
   * a real clock here and the service's tests can assert a timestamp rather than
   * `null`. That is the one thing this adapter asks of its caller.
   */
  readonly now: () => Date;
}): MemorySnapshotPort => {
  const rows: SnapshotMetadata[] = [];

  const laneInScope = (
    workspaceId: WorkspaceId,
    laneId: LaneId,
    sessionId?: SessionId,
  ): boolean => {
    const lane = options.lanes.lanes.get(laneId);
    return (
      lane !== undefined &&
      lane.workspaceId === workspaceId &&
      (sessionId === undefined || lane.sessionId === sessionId)
    );
  };

  const findIn = (workspaceId: WorkspaceId, laneId: LaneId, snapshotId: SnapshotId) =>
    rows.find(
      (row) =>
        row.workspaceId === workspaceId && row.laneId === laneId && row.snapshotId === snapshotId,
    );

  const publish = async (input: {
    readonly metadata: SnapshotMetadata;
  }): Promise<SnapshotStoreResult> => {
    const { metadata } = input;
    if (!laneInScope(metadata.workspaceId, metadata.laneId, metadata.sessionId)) {
      return undefined;
    }
    const seen = rows.find(
      (row) =>
        row.workspaceId === metadata.workspaceId &&
        row.laneId === metadata.laneId &&
        row.idempotencyKey === metadata.idempotencyKey,
    );
    if (seen !== undefined) {
      return sameSnapshotPublication(seen, metadata)
        ? { status: "duplicate", snapshot: seen }
        : { status: "conflict", reason: "idempotency_key_reused" };
    }
    const seenById = rows.find((row) => row.snapshotId === metadata.snapshotId);
    if (seenById !== undefined) {
      return { status: "conflict", reason: "snapshot_id_reused" };
    }
    rows.push(metadata);
    return { status: "stored", snapshot: metadata };
  };

  const find = async (input: {
    readonly workspaceId: WorkspaceId;
    readonly laneId: LaneId;
    readonly snapshotId: SnapshotId;
  }): Promise<SnapshotMetadata | undefined> => {
    if (!laneInScope(input.workspaceId, input.laneId)) {
      return undefined;
    }
    return findIn(input.workspaceId, input.laneId, input.snapshotId);
  };

  const list = async (input: {
    readonly workspaceId: WorkspaceId;
    readonly laneId: LaneId;
    readonly limit: number;
  }): Promise<readonly SnapshotMetadata[]> => {
    if (!laneInScope(input.workspaceId, input.laneId)) {
      return [];
    }
    return rows
      .filter((row) => row.workspaceId === input.workspaceId && row.laneId === input.laneId)
      .slice()
      .sort((left, right) => {
        const delta = Date.parse(right.createdAt) - Date.parse(left.createdAt);
        return delta === 0 ? right.snapshotId.localeCompare(left.snapshotId) : delta;
      })
      .slice(0, input.limit);
  };

  const review = async (input: {
    readonly workspaceId: WorkspaceId;
    readonly sessionId: SessionId;
    readonly laneId: LaneId;
    readonly snapshotId: SnapshotId;
    readonly reviewerId: UserId;
  }): Promise<SnapshotReviewResult> => {
    const index = rows.findIndex(
      (row) =>
        row.workspaceId === input.workspaceId &&
        row.sessionId === input.sessionId &&
        row.laneId === input.laneId &&
        row.snapshotId === input.snapshotId,
    );
    if (!laneInScope(input.workspaceId, input.laneId, input.sessionId) || index < 0) {
      return undefined;
    }
    const current = rows[index] as SnapshotMetadata;
    if (current.state === "reviewed") {
      // The same reviewer retrying is the idempotent case; anyone else meeting
      // an already-reviewed row is the conflict the contract names.
      return current.reviewedBy === input.reviewerId
        ? { status: "duplicate", snapshot: current }
        : { status: "conflict", reason: "already_reviewed" };
    }
    if (current.state !== "published") {
      return { status: "conflict", reason: "not_published" };
    }
    const reviewed: SnapshotMetadata = {
      ...current,
      state: "reviewed",
      reviewedBy: input.reviewerId,
    };
    rows[index] = reviewed;
    return { status: "reviewed", snapshot: reviewed };
  };

  const recordApply = async (
    input: SnapshotApplyRecordInput,
  ): Promise<SnapshotApplyRecordResult> => {
    const index = rows.findIndex(
      (row) =>
        row.workspaceId === input.workspaceId &&
        row.laneId === input.sourceLaneId &&
        row.snapshotId === input.snapshotId,
    );
    if (!laneInScope(input.workspaceId, input.sourceLaneId, input.sessionId) || index < 0) {
      return undefined;
    }
    const current = rows[index] as SnapshotMetadata;
    if (current.state === "applied" || current.state === "conflicted") {
      return current.appliedLaneId === input.targetLaneId &&
        current.appliedResult === input.resultCode
        ? { status: "duplicate", snapshot: current }
        : { status: "conflict", reason: "already_applied" };
    }
    if (current.state !== "reviewed") {
      return { status: "conflict", reason: "not_reviewed" };
    }
    const applied: SnapshotMetadata = {
      ...current,
      state: input.resultCode === "ok" ? "applied" : "conflicted",
      appliedLaneId: input.targetLaneId,
      appliedResult: input.resultCode,
    };
    rows[index] = applied;
    return { status: "recorded", snapshot: applied };
  };

  const resolve = async (input: SnapshotResolveInput): Promise<SnapshotResolveResult> => {
    const index = rows.findIndex(
      (row) =>
        row.workspaceId === input.workspaceId &&
        row.laneId === input.sourceLaneId &&
        row.snapshotId === input.snapshotId,
    );
    if (!laneInScope(input.workspaceId, input.sourceLaneId, input.sessionId) || index < 0) {
      return undefined;
    }
    const current = rows[index] as SnapshotMetadata;
    if (current.state === "conflicted" && current.resolvedAt !== null) {
      // Only the lane the merge landed in can settle it; a second lane naming
      // the same snapshot is a conflict rather than a duplicate.
      return current.appliedLaneId === input.targetLaneId
        ? { status: "duplicate", snapshot: current }
        : { status: "conflict", reason: "already_applied" };
    }
    if (current.state !== "conflicted") {
      return { status: "conflict", reason: "not_conflicted" };
    }
    const resolved: SnapshotMetadata = { ...current, resolvedAt: options.now().toISOString() };
    rows[index] = resolved;
    return { status: "resolved", snapshot: resolved };
  };

  return { publish, find, list, review, recordApply, resolve, rows };
};
