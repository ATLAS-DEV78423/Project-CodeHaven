import {
  type DeviceId,
  type LaneId,
  laneIdSchema,
  type SessionId,
  SNAPSHOT_PAGE_LIMIT,
  type SnapshotConflict,
  type SnapshotId,
  type SnapshotMetadata,
  sessionIdSchema,
  snapshotApplyRecordPayloadSchema,
  snapshotIdSchema,
  snapshotPublishPayloadSchema,
  snapshotResolvePayloadSchema,
  type WorkspaceId,
} from "@codehaven/contracts";
import type { AuditRecorder } from "./audit.ts";
import { allowedFor, type ServiceActor } from "./authorization.ts";
import type {
  LanePort,
  MembershipPort,
  SessionPort,
  SnapshotApplyRecordResult,
  SnapshotPort,
  SnapshotResolveResult,
  SnapshotReviewResult,
  SnapshotStoreResult,
} from "./ports.ts";

/**
 * The snapshot service: publish, read, and the two transitions.
 *
 * WHAT AUTHORIZES WHAT
 *
 * - publish is `snapshot.publish` AND the caller is the lane's `actorId` AND the
 *   body's `authorId`/`deviceId` are the caller's own. A snapshot is attributed
 *   by construction; a body that names someone else is a forged record.
 * - read is `snapshot.read`; a member may read any lane in the session.
 * - review is `snapshot.review`, and the reviewer is NOT the author. The design's
 *   risk table names the failure this prevents: an agent accepting its own
 *   incomplete work. The refusal is `forbidden` with no detail, like every other.
 * - apply is `snapshot.apply`, the caller owns the TARGET lane, and the target
 *   differs from the source. A lane applies incoming work into itself; it does
 *   not record an apply into someone else's worktree.
 *
 * WHAT MAY TRAVEL
 *
 * `snapshotPublishPayloadSchema` is the metadata minus the path's three ids,
 * minus `state` and minus the evidence `reviewedBy`/`appliedLaneId`/
 * `appliedResult`: no source, no diff, no prompt, no path, and no self-review.
 * The service stamps the state the transition produces, and a publish stamps
 * the evidence as three nulls. A refused value is never echoed.
 */

export type SnapshotRejection = "forbidden" | "not_found" | "invalid";

export type SnapshotOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: SnapshotRejection }
  | { readonly ok: false; readonly reason: "conflict"; readonly conflict: SnapshotConflict };

export type PublishSnapshotInput = ServiceActor & {
  readonly deviceId: DeviceId;
  readonly sessionId: SessionId;
  readonly laneId: LaneId;
  readonly snapshot: unknown;
};

export type ReviewSnapshotInput = ServiceActor & {
  readonly sessionId: SessionId;
  readonly laneId: LaneId;
  readonly snapshotId: SnapshotId;
};

export type ReadSnapshotsInput = ServiceActor & {
  readonly sessionId: SessionId;
  readonly laneId: LaneId;
  readonly limit: number;
};

export type RecordSnapshotApplyInput = ServiceActor & {
  readonly sessionId: SessionId;
  readonly sourceLaneId: LaneId;
  readonly snapshotId: SnapshotId;
  readonly body: unknown;
};

export type ResolveSnapshotInput = RecordSnapshotApplyInput;

export type SnapshotService = {
  readonly publish: (input: PublishSnapshotInput) => Promise<SnapshotOutcome<SnapshotMetadata>>;
  readonly list: (
    input: ReadSnapshotsInput,
  ) => Promise<SnapshotOutcome<readonly SnapshotMetadata[]>>;
  readonly review: (input: ReviewSnapshotInput) => Promise<SnapshotOutcome<SnapshotMetadata>>;
  readonly recordApply: (
    input: RecordSnapshotApplyInput,
  ) => Promise<SnapshotOutcome<SnapshotMetadata>>;
  readonly resolve: (input: ResolveSnapshotInput) => Promise<SnapshotOutcome<SnapshotMetadata>>;
};

export type SnapshotServiceOptions = {
  readonly snapshots: SnapshotPort;
  readonly sessions: SessionPort;
  readonly lanes: LanePort;
  readonly memberships: MembershipPort;
  readonly audit: AuditRecorder;
};

const ok = <T>(value: T): SnapshotOutcome<T> => ({ ok: true, value });
const refuse = <T>(reason: SnapshotRejection): SnapshotOutcome<T> => ({ ok: false, reason });
const conflict = <T>(reason: SnapshotConflict): SnapshotOutcome<T> => ({
  ok: false,
  reason: "conflict",
  conflict: reason,
});

/**
 * Whether two publications are the SAME stored snapshot.
 *
 * The idempotency rule is "same lane and idempotency key, identical metadata".
 * One function, used by every adapter, so the memory and Postgres stores cannot
 * disagree about what a retry is. The timestamps are compared as instants: a
 * `timestamptz` stores microseconds, and a caller that sent a longer fractional
 * second must not read back as different content.
 *
 * `state` is deliberately not compared, so a publish retry after the row was
 * reviewed is still the same publication and answers `duplicate` with the row as
 * it stands now.
 */
export const sameSnapshotPublication = (left: SnapshotMetadata, right: SnapshotMetadata): boolean =>
  left.snapshotId === right.snapshotId &&
  left.workspaceId === right.workspaceId &&
  left.sessionId === right.sessionId &&
  left.laneId === right.laneId &&
  left.baseCommit === right.baseCommit &&
  left.commit === right.commit &&
  left.tree === right.tree &&
  left.ref === right.ref &&
  left.authorId === right.authorId &&
  left.deviceId === right.deviceId &&
  left.idempotencyKey === right.idempotencyKey &&
  Date.parse(left.createdAt) === Date.parse(right.createdAt);

/**
 * The shared tail of every store call.
 *
 * The three adapters answer with the same variant set, so the mapping to the
 * service's outcome is written once: `undefined` is `not_found`, a conflict
 * carries its reason, and everything else is a value.
 */
const settle = (
  result:
    | SnapshotStoreResult
    | SnapshotReviewResult
    | SnapshotApplyRecordResult
    | SnapshotResolveResult,
): SnapshotOutcome<SnapshotMetadata> => {
  if (result === undefined) {
    return refuse("not_found");
  }
  if (result.status === "conflict") {
    return conflict(result.reason);
  }
  return ok(result.snapshot);
};

export const createSnapshotService = (options: SnapshotServiceOptions): SnapshotService => {
  const { snapshots, sessions, lanes, memberships, audit } = options;

  const allowed = (
    input: ServiceActor,
    action: "snapshot.read" | "snapshot.publish" | "snapshot.review" | "snapshot.apply",
  ) => allowedFor(memberships, input, action, "snapshot");

  const openScope = async (input: {
    readonly workspaceId: WorkspaceId;
    readonly sessionId: SessionId;
    readonly laneId: LaneId;
  }) => {
    const session = await sessions.findSession(input.workspaceId, input.sessionId);
    if (session === undefined) {
      return undefined;
    }
    const lane = await lanes.findLane(input.workspaceId, input.laneId);
    if (lane === undefined || lane.sessionId !== input.sessionId) {
      return undefined;
    }
    return { session, lane };
  };

  const invalidIds = (sessionId: SessionId, laneId: LaneId): boolean =>
    !sessionIdSchema.safeParse(sessionId).success || !laneIdSchema.safeParse(laneId).success;

  const invalidScope = (input: {
    readonly sessionId: SessionId;
    readonly laneId: LaneId;
  }): boolean => invalidIds(input.sessionId, input.laneId);

  const publish = async (
    input: PublishSnapshotInput,
  ): Promise<SnapshotOutcome<SnapshotMetadata>> => {
    if (!(await allowed(input, "snapshot.publish"))) {
      return refuse("forbidden");
    }
    if (invalidScope(input)) {
      return refuse("invalid");
    }
    const parsed = snapshotPublishPayloadSchema.safeParse(input.snapshot);
    if (!parsed.success) {
      return refuse("invalid");
    }
    // Attribution by construction: the body cannot name another person or
    // another machine's device.
    if (parsed.data.authorId !== input.actorUserId || parsed.data.deviceId !== input.deviceId) {
      return refuse("forbidden");
    }
    const scope = await openScope(input);
    if (scope === undefined) {
      return refuse("not_found");
    }
    if (scope.lane.actorId !== input.actorUserId) {
      return refuse("forbidden");
    }

    const stored = await snapshots.publish({
      metadata: {
        ...parsed.data,
        workspaceId: input.workspaceId,
        sessionId: input.sessionId,
        laneId: input.laneId,
        state: "published",
        // The payload cannot name these, so the service says what is true of a
        // snapshot that has just been published: nobody has reviewed it and it
        // has not been applied anywhere.
        reviewedBy: null,
        appliedLaneId: null,
        appliedResult: null,
        resolvedAt: null,
      },
    });
    return settle(stored);
  };

  const list = async (
    input: ReadSnapshotsInput,
  ): Promise<SnapshotOutcome<readonly SnapshotMetadata[]>> => {
    if (!(await allowed(input, "snapshot.read"))) {
      return refuse("forbidden");
    }
    if (invalidScope(input)) {
      return refuse("invalid");
    }
    if (!Number.isInteger(input.limit) || input.limit < 1) {
      return refuse("invalid");
    }
    if ((await openScope(input)) === undefined) {
      return refuse("not_found");
    }
    const rows = await snapshots.list({
      workspaceId: input.workspaceId,
      laneId: input.laneId,
      limit: Math.min(input.limit, SNAPSHOT_PAGE_LIMIT),
    });
    return ok(rows);
  };

  const review = async (input: ReviewSnapshotInput): Promise<SnapshotOutcome<SnapshotMetadata>> => {
    if (!(await allowed(input, "snapshot.review"))) {
      return refuse("forbidden");
    }
    if (invalidScope(input) || !snapshotIdSchema.safeParse(input.snapshotId).success) {
      return refuse("invalid");
    }
    if ((await openScope(input)) === undefined) {
      return refuse("not_found");
    }
    const current = await snapshots.find({
      workspaceId: input.workspaceId,
      laneId: input.laneId,
      snapshotId: input.snapshotId,
    });
    if (current === undefined) {
      return refuse("not_found");
    }
    // The design's self-acceptance risk, refused at the one place that knows
    // who wrote the row.
    if (current.authorId === input.actorUserId) {
      return refuse("forbidden");
    }

    const result = await snapshots.review({
      workspaceId: input.workspaceId,
      sessionId: input.sessionId,
      laneId: input.laneId,
      snapshotId: input.snapshotId,
      reviewerId: input.actorUserId,
    });
    // A duplicate is an idempotent retry, not a second decision: the audit log
    // records the review that happened, once.
    if (result !== undefined && result.status === "reviewed") {
      await audit.record({
        workspaceId: input.workspaceId,
        actorUserId: input.actorUserId,
        action: "snapshot.review",
        targetType: "snapshot",
        targetId: input.snapshotId,
        metadata: { state: result.snapshot.state },
      });
    }
    return settle(result);
  };

  const recordApply = async (
    input: RecordSnapshotApplyInput,
  ): Promise<SnapshotOutcome<SnapshotMetadata>> => {
    if (!(await allowed(input, "snapshot.apply"))) {
      return refuse("forbidden");
    }
    if (
      invalidIds(input.sessionId, input.sourceLaneId) ||
      !snapshotIdSchema.safeParse(input.snapshotId).success
    ) {
      return refuse("invalid");
    }
    const parsed = snapshotApplyRecordPayloadSchema.safeParse(input.body);
    if (!parsed.success) {
      return refuse("invalid");
    }
    if (parsed.data.targetLaneId === input.sourceLaneId) {
      return refuse("invalid");
    }
    if (
      (await openScope({
        workspaceId: input.workspaceId,
        sessionId: input.sessionId,
        laneId: input.sourceLaneId,
      })) === undefined
    ) {
      return refuse("not_found");
    }
    const target = await lanes.findLane(input.workspaceId, parsed.data.targetLaneId);
    if (target === undefined || target.sessionId !== input.sessionId) {
      return refuse("not_found");
    }
    // The lane that applies is the lane that owns the worktree; only its actor
    // may say what happened to it.
    if (target.actorId !== input.actorUserId) {
      return refuse("forbidden");
    }

    const result = await snapshots.recordApply({
      workspaceId: input.workspaceId,
      sessionId: input.sessionId,
      sourceLaneId: input.sourceLaneId,
      snapshotId: input.snapshotId,
      targetLaneId: parsed.data.targetLaneId,
      resultCode: parsed.data.resultCode,
      conflictedPaths: parsed.data.conflictedPaths,
    });
    if (result !== undefined && result.status === "recorded") {
      await audit.record({
        workspaceId: input.workspaceId,
        actorUserId: input.actorUserId,
        action: "snapshot.apply",
        targetType: "snapshot",
        targetId: input.snapshotId,
        // Ids and a result code; never a path.
        metadata: { state: result.snapshot.state, targetLaneId: parsed.data.targetLaneId },
      });
    }
    return settle(result);
  };

  /**
   * Settles a conflict a snapshot left in the target lane.
   *
   * Authorized exactly as `recordApply` is, and by the same capability: saying a
   * conflict is settled is a statement about a worktree, so the lane that owns
   * the worktree is the only one that may make it. Reusing `snapshot.apply`
   * rather than minting a capability is deliberate — a role that may apply a
   * snapshot is the role that may finish applying it, and a separate verb would
   * be a second permission to keep in step with the first.
   */
  const resolve = async (
    input: ResolveSnapshotInput,
  ): Promise<SnapshotOutcome<SnapshotMetadata>> => {
    if (!(await allowed(input, "snapshot.apply"))) {
      return refuse("forbidden");
    }
    if (
      invalidIds(input.sessionId, input.sourceLaneId) ||
      !snapshotIdSchema.safeParse(input.snapshotId).success
    ) {
      return refuse("invalid");
    }
    const parsed = snapshotResolvePayloadSchema.safeParse(input.body);
    if (!parsed.success) {
      return refuse("invalid");
    }
    // A snapshot never applies to its own lane, so no conflict can exist there
    // for that lane to settle. Refused as `invalid` for the same reason
    // `recordApply` refuses it: the request is incoherent, not unauthorized.
    if (parsed.data.targetLaneId === input.sourceLaneId) {
      return refuse("invalid");
    }
    if (
      (await openScope({
        workspaceId: input.workspaceId,
        sessionId: input.sessionId,
        laneId: input.sourceLaneId,
      })) === undefined
    ) {
      return refuse("not_found");
    }
    const target = await lanes.findLane(input.workspaceId, parsed.data.targetLaneId);
    if (target === undefined || target.sessionId !== input.sessionId) {
      return refuse("not_found");
    }
    if (target.actorId !== input.actorUserId) {
      return refuse("forbidden");
    }

    const result = await snapshots.resolve({
      workspaceId: input.workspaceId,
      sessionId: input.sessionId,
      sourceLaneId: input.sourceLaneId,
      snapshotId: input.snapshotId,
      targetLaneId: parsed.data.targetLaneId,
    });
    if (result !== undefined && result.status === "resolved") {
      await audit.record({
        workspaceId: input.workspaceId,
        actorUserId: input.actorUserId,
        action: "snapshot.resolve",
        targetType: "snapshot",
        targetId: input.snapshotId,
        // Ids only, like every other snapshot record: the paths a conflict named
        // stay in the worktree that owns them.
        metadata: { state: result.snapshot.state, targetLaneId: parsed.data.targetLaneId },
      });
    }
    return settle(result);
  };

  return { publish, list, review, recordApply, resolve };
};
