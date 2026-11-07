import {
  agentCapabilitiesSchema,
  type LaneEventRecord,
  type LaneEventReplay,
  type LaneId,
  laneEventReplaySchema,
  type PlanStepId,
  repoRelativePathSchema,
  type SessionId,
  type UserId,
  type WorkspaceRole,
} from "@codehaven/contracts";
import type {
  MissionControlAccess,
  MissionControlActivity,
  MissionControlAgentState,
  MissionControlAgentStatus,
  MissionControlAnchorState,
  MissionControlComment,
  MissionControlConnection,
  MissionControlCoordinationState,
  MissionControlLane,
  MissionControlLaneEvent,
  MissionControlParticipant,
  MissionControlPlanState,
  MissionControlPlanStep,
  MissionControlPresence,
  MissionControlSession,
  MissionControlSessionState,
  MissionControlSnapshot,
  MissionControlSnapshotStatus,
  MissionControlTermination,
  MissionControlWorktree,
} from "./mission-control.ts";

/**
 * The wire adapter: route responses in, a snapshot out.
 *
 * WHY THIS IS A SEPARATE FILE FROM THE MODEL
 *
 * The model is about meaning — which row, which next action. This file is about
 * shape — what the control plane actually sends. Keeping them apart is what lets
 * the model be tested with a snapshot a person wrote, and this file be tested
 * with the JSON the DTO builders produce.
 *
 * WHAT IT REFUSES, AND WHY REFUSING IS THE RIGHT ANSWER
 *
 * Every field is read by name and validated; nothing is spread. An envelope that
 * is not the shape it claims to be is `malformed`, not an empty surface: a
 * surface that silently drops what it cannot read shows a session that looks
 * calm while it is actually unreadable. A row whose enum value this build does
 * not know is refused for the same reason — the client cannot render a state it
 * has no words for, and guessing would invent a fact.
 *
 * WHAT IT DELIBERATELY THROWS AWAY
 *
 * An activity event on the wire carries a `payload`. This adapter reads
 * `eventId`, `actorId`, `type`, `occurredAt` and `workspaceSequence` and never
 * touches `payload` — which is where a producer would put a task description, a
 * diff, a prompt, or an agent's output. Dropping it here is the structural half
 * of "Mission Control does not expose private agent transcript or source
 * content": the content never becomes part of the snapshot, so no later code can
 * render it. A test plants a sentinel in a payload and asserts it never appears.
 */

/** A JSON object, as the wire delivers it. */
type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const asNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const asArray = (value: unknown): unknown[] | undefined =>
  Array.isArray(value) ? value : undefined;

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | undefined => {
  const text = asString(value);
  return text !== undefined && (allowed as readonly string[]).includes(text)
    ? (text as T)
    : undefined;
};

const ROLES: readonly WorkspaceRole[] = ["owner", "editor", "commenter", "viewer"];
const SESSION_STATES: readonly MissionControlSessionState[] = ["open", "closed"];
const PLAN_STATES: readonly MissionControlPlanState[] = [
  "pending",
  "in_progress",
  "done",
  "blocked",
  "abandoned",
];
const AGENT_STATUSES: readonly MissionControlAgentStatus[] = [
  "idle",
  "working",
  "waiting",
  "interrupted",
];
const COORDINATION_STATES: readonly MissionControlCoordinationState[] = [
  "active",
  "waiting",
  "paused",
  "released",
  "completed",
];
const ANCHOR_STATES: readonly MissionControlAnchorState[] = ["anchored", "outdated", "orphaned"];
const AGENT_STATES: readonly MissionControlAgentState[] = [
  "queued",
  "running",
  "waiting-approval",
  "blocked",
  "completed",
  "failed",
  "cancelled",
];
const TERMINATIONS: readonly MissionControlTermination[] = [
  "provider-cancelled",
  "bridge-terminated",
];
const WORKTREE_STATES: readonly MissionControlWorktree["state"][] = [
  "ready",
  "managed",
  "shared-checkout",
  "missing",
  "cleanup_pending",
  "unknown",
];
const SNAPSHOT_STATES: readonly MissionControlSnapshotStatus[] = [
  "none",
  "local",
  "published",
  "reviewed",
  "applied",
  "merged",
  "conflicted",
];

/**
 * What the editor has fetched, before it is trusted.
 *
 * Each field is the parsed JSON body of the route that serves it, or absent when
 * that route has not answered. `session` is the session view body —
 * `{ session, participants }` — because the route serves the two together.
 */
export interface MissionControlWirePayload {
  readonly access: MissionControlAccess;
  readonly connection: MissionControlConnection;
  /** The reader's clock. Presence expiry is a predicate over this. */
  readonly at: string;
  readonly session?: unknown;
  readonly lanes?: unknown;
  /**
   * One lane's replay page, by lane id, as `GET …/lanes/:laneId/events` served
   * it. A lane with no entry has no replay to show; a page that cannot be read
   * refuses the surface.
   */
  readonly laneEvents?: unknown;
  readonly plan?: unknown;
  readonly activity?: unknown;
  readonly comments?: unknown;
  readonly presence?: unknown;
}

/** The adapter's answer. Malformed input is refused, never half-read. */
export type MissionControlWireResult =
  | { readonly ok: true; readonly snapshot: MissionControlSnapshot }
  | { readonly ok: false; readonly reason: "malformed" };

const malformed: MissionControlWireResult = { ok: false, reason: "malformed" };

/** A required string field, or nothing. */
const field = (source: Json, key: string): string | undefined => asString(source[key]);

/** The session view: `{ session, participants }`. */
const readSession = (
  payload: unknown,
): { session: MissionControlSession; participants: MissionControlParticipant[] } | undefined => {
  if (!isObject(payload) || !isObject(payload.session)) {
    return undefined;
  }
  const raw = payload.session;
  const sessionId = field(raw, "sessionId");
  const goal = field(raw, "goal");
  const baseCommit = field(raw, "baseCommit");
  const state = oneOf(raw.state, SESSION_STATES);
  if (
    sessionId === undefined ||
    goal === undefined ||
    baseCommit === undefined ||
    state === undefined
  ) {
    return undefined;
  }

  const rawParticipants = payload.participants === undefined ? [] : payload.participants;
  const rows = asArray(rawParticipants);
  if (rows === undefined) {
    return undefined;
  }
  const participants: MissionControlParticipant[] = [];
  for (const row of rows) {
    if (!isObject(row)) {
      return undefined;
    }
    const userId = field(row, "userId");
    const role = oneOf(row.role, ROLES);
    const joinedAt = field(row, "joinedAt");
    if (userId === undefined || role === undefined || joinedAt === undefined) {
      return undefined;
    }
    const removedAt = row.removedAt === undefined ? undefined : field(row, "removedAt");
    if (row.removedAt !== undefined && removedAt === undefined) {
      return undefined;
    }
    participants.push({
      userId: userId as UserId,
      role,
      joinedAt,
      ...(removedAt === undefined ? {} : { removedAt }),
    });
  }

  return {
    session: {
      sessionId: sessionId as SessionId,
      goal,
      state,
      baseCommit,
    },
    participants,
  };
};

/**
 * The replay pages the host fetched, by lane id.
 *
 * The bodies stay raw until a lane asks for one. A page for a lane this
 * snapshot does not show is ignored rather than validated: it cannot reach a
 * row, so refusing the whole surface over it would report a failure the reader
 * has no lane to see.
 */
const readLaneReplays = (value: unknown): ReadonlyMap<string, unknown> | undefined => {
  if (value === undefined) {
    return new Map();
  }
  return isObject(value) ? new Map(Object.entries(value)) : undefined;
};

/**
 * One stored record, projected to the four facts a row may carry.
 *
 * There is exactly one of these mappings. The read path (`lastLaneEvent`) and
 * the incremental path (`applyLaneChange`) both call it, so a row means the same
 * thing after a replay read and after a stream frame. A second projection here
 * is how the two paths would drift: the same lane would describe itself one way
 * when the surface opened and another way when an event arrived.
 */
export const projectLaneEvent = (record: LaneEventRecord): MissionControlLaneEvent => ({
  type: record.type,
  agentState: record.agentState,
  occurredAt: record.occurredAt,
  laneSequence: record.laneSequence,
  ...(record.browserActivity === undefined ? {} : { browserActivity: record.browserActivity }),
});

/**
 * The last event in one lane's replay page, projected to the four facts a row
 * may carry.
 *
 * The highest `laneSequence` wins rather than the last array entry: the route
 * serves ascending pages today, and a surface that trusted the order would show
 * an older event if that ever changed.
 *
 * A page that is not `caughtUp` ends before the lane's highest sequence, so its
 * last row is NOT the last durable event. This adapter paints nothing rather
 * than a stale event; the caller pages or asks again with a later cursor, and
 * this adapter does not loop.
 */
const lastLaneEvent = (page: LaneEventReplay | undefined): MissionControlLaneEvent | undefined => {
  if (page === undefined || !page.caughtUp || page.events.length === 0) {
    return undefined;
  }
  const last = page.events.reduce((highest, candidate) =>
    candidate.laneSequence > highest.laneSequence ? candidate : highest,
  );
  return projectLaneEvent(last);
};

/** Last browser state in a complete replay page, by lane sequence. */
const lastBrowserActivity = (page: LaneEventReplay | undefined): "started" | "finished" | undefined => {
  if (page === undefined || !page.caughtUp) return undefined;
  return page.events
    .filter((event) => event.type === "browser_activity" && event.browserActivity !== undefined)
    .reduce<(typeof page.events)[number] | undefined>(
      (latest, candidate) => latest === undefined || candidate.laneSequence > latest.laneSequence ? candidate : latest,
      undefined,
    )?.browserActivity;
};

/** The lanes body: `{ lanes: [...] }`, with each lane's replay attached by id. */
const readLanes = (
  payload: unknown,
  laneEvents: ReadonlyMap<string, unknown>,
): MissionControlLane[] | undefined => {
  if (!isObject(payload)) {
    return undefined;
  }
  const rows = asArray(payload.lanes);
  if (rows === undefined) {
    return undefined;
  }
  const lanes: MissionControlLane[] = [];
  for (const row of rows) {
    if (!isObject(row)) {
      return undefined;
    }
    const laneId = field(row, "laneId");
    const actorId = field(row, "actorId");
    const providerId = field(row, "providerId");
    const ownerId = row.ownerId === undefined ? undefined : field(row, "ownerId");
    if (row.ownerId !== undefined && ownerId === undefined) {
      return undefined;
    }
    const task =
      row.task === undefined
        ? row.taskTitle === undefined
          ? undefined
          : field(row, "taskTitle")
        : typeof row.task === "string"
          ? row.task
          : isObject(row.task)
            ? field(row.task, "title")
            : undefined;
    if ((row.task !== undefined || row.taskTitle !== undefined) && task === undefined) {
      return undefined;
    }
    const agentStatus = oneOf(row.agentStatus, AGENT_STATUSES);
    const coordinationState = oneOf(row.coordinationState, COORDINATION_STATES);
    const wireAgentState =
      row.agentState === undefined ? undefined : oneOf(row.agentState, AGENT_STATES);
    const termination =
      row.termination === undefined ? undefined : oneOf(row.termination, TERMINATIONS);
    if (
      (row.agentState !== undefined && wireAgentState === undefined) ||
      (row.termination !== undefined && termination === undefined)
    ) {
      return undefined;
    }
    const parsedCapabilities =
      row.capabilities === undefined || Array.isArray(row.capabilities)
        ? undefined
        : agentCapabilitiesSchema.safeParse(row.capabilities);
    if (parsedCapabilities !== undefined && !parsedCapabilities.success) {
      return undefined;
    }
    const worktree = readWorktree(row.worktree);
    if (row.worktree !== undefined && worktree === undefined) {
      return undefined;
    }
    const snapshotStatus = readSnapshotStatus(row.snapshotStatus ?? row.snapshot);
    if (
      (row.snapshotStatus !== undefined || row.snapshot !== undefined) &&
      snapshotStatus === undefined
    ) {
      return undefined;
    }
    if (
      laneId === undefined ||
      actorId === undefined ||
      providerId === undefined ||
      agentStatus === undefined ||
      coordinationState === undefined
    ) {
      return undefined;
    }
    const leftAt = row.leftAt === undefined ? undefined : field(row, "leftAt");
    if (row.leftAt !== undefined && leftAt === undefined) {
      return undefined;
    }
    const rawPage = laneEvents.get(laneId);
    const parsedPage = rawPage === undefined ? undefined : laneEventReplaySchema.safeParse(rawPage);
    if (parsedPage !== undefined && !parsedPage.success) {
      return undefined;
    }
    const lastEvent = lastLaneEvent(parsedPage?.success ? parsedPage.data : undefined);
    const browserActivity = lastBrowserActivity(parsedPage?.success ? parsedPage.data : undefined);
    // The durable event is the later fact. A lane whose registry state disagrees
    // with its last stored event is showing the stale one, so the event wins.
    const agentState = lastEvent?.agentState ?? wireAgentState;
    lanes.push({
      laneId: laneId as LaneId,
      actorId,
      providerId,
      ...(ownerId === undefined ? {} : { ownerId }),
      ...(task === undefined ? {} : { task }),
      ...(agentState === undefined ? {} : { agentState }),
      agentStatus,
      coordinationState,
      ...(termination === undefined ? {} : { termination }),
      ...(lastEvent === undefined ? {} : { lastEvent }),
      ...(browserActivity === undefined ? {} : { browserActivity }),
      ...(worktree === undefined ? {} : { worktree }),
      ...(snapshotStatus === undefined ? {} : { snapshotStatus }),
      ...(parsedCapabilities?.success ? { capabilities: parsedCapabilities.data } : {}),
      ...(leftAt === undefined ? {} : { leftAt }),
    });
  }
  return lanes;
};

const readWorktree = (value: unknown): MissionControlWorktree | undefined => {
  if (!isObject(value)) {
    return undefined;
  }
  const state = value.state === undefined ? "unknown" : oneOf(value.state, WORKTREE_STATES);
  // Absolute worktree paths are bridge-local and must never cross the API wire.
  // The pure presentation model may still receive a local path from the bridge,
  // but this adapter refuses one in a control-plane response.
  if (value.path !== undefined) {
    return undefined;
  }
  const label = value.label === undefined ? undefined : field(value, "label");
  const branch = value.branch === undefined ? undefined : field(value, "branch");
  const baseCommit = value.baseCommit === undefined ? undefined : field(value, "baseCommit");
  if (
    state === undefined ||
    (value.label !== undefined && label === undefined) ||
    (value.branch !== undefined && branch === undefined) ||
    (value.baseCommit !== undefined && baseCommit === undefined)
  ) {
    return undefined;
  }
  return {
    state,
    ...(label === undefined ? {} : { label }),
    ...(branch === undefined ? {} : { branch }),
    ...(baseCommit === undefined ? {} : { baseCommit }),
  };
};

const readSnapshotStatus = (value: unknown): MissionControlSnapshotStatus | undefined => {
  if (value === undefined) return undefined;
  if (typeof value === "string") return oneOf(value, SNAPSHOT_STATES);
  if (!isObject(value)) return undefined;
  return oneOf(value.status ?? value.state, SNAPSHOT_STATES);
};

/** The plan body: `{ steps: [...], dependencies: [...] }`. */
const readPlan = (payload: unknown): MissionControlPlanStep[] | undefined => {
  if (!isObject(payload)) {
    return undefined;
  }
  const rows = asArray(payload.steps);
  if (rows === undefined) {
    return undefined;
  }
  const edges = payload.dependencies === undefined ? [] : asArray(payload.dependencies);
  if (edges === undefined) {
    return undefined;
  }

  // The dependency edges arrive separately, so they are folded onto the step they
  // belong to. A step with no edge gets an empty list, not an absent field: the
  // surface's "no dependencies" line has to be true.
  const dependsOn = new Map<string, PlanStepId[]>();
  for (const edge of edges) {
    if (!isObject(edge)) {
      return undefined;
    }
    const stepId = field(edge, "stepId");
    const dependsOnStepId = field(edge, "dependsOnStepId");
    if (stepId === undefined || dependsOnStepId === undefined) {
      return undefined;
    }
    const existing = dependsOn.get(stepId) ?? [];
    existing.push(dependsOnStepId as PlanStepId);
    dependsOn.set(stepId, existing);
  }

  const steps: MissionControlPlanStep[] = [];
  for (const row of rows) {
    if (!isObject(row)) {
      return undefined;
    }
    const stepId = field(row, "stepId");
    const ordinal = asNumber(row.ordinal);
    const title = field(row, "title");
    const state = oneOf(row.state, PLAN_STATES);
    const version = asNumber(row.version);
    if (
      stepId === undefined ||
      ordinal === undefined ||
      title === undefined ||
      state === undefined ||
      version === undefined
    ) {
      return undefined;
    }
    const laneId = row.laneId === undefined ? undefined : field(row, "laneId");
    if (row.laneId !== undefined && laneId === undefined) {
      return undefined;
    }
    steps.push({
      stepId: stepId as PlanStepId,
      ordinal,
      title,
      state,
      version,
      ...(laneId === undefined ? {} : { laneId: laneId as LaneId }),
      dependsOn: dependsOn.get(stepId) ?? [],
    });
  }
  return steps;
};

/**
 * The activity body: `{ events: [...] }`.
 *
 * `payload` is not read. That is the point of this function.
 */
const readActivity = (payload: unknown): MissionControlActivity[] | undefined => {
  if (!isObject(payload)) {
    return undefined;
  }
  const rows = asArray(payload.events);
  if (rows === undefined) {
    return undefined;
  }
  const events: MissionControlActivity[] = [];
  for (const row of rows) {
    if (!isObject(row)) {
      return undefined;
    }
    const type = field(row, "type");
    const occurredAt = field(row, "occurredAt");
    const sequence = asNumber(row.workspaceSequence) ?? asNumber(row.sessionSequence);
    if (type === undefined || occurredAt === undefined || sequence === undefined) {
      return undefined;
    }
    const actorId = row.actorId === undefined ? undefined : field(row, "actorId");
    if (row.actorId !== undefined && actorId === undefined) {
      return undefined;
    }
    events.push({
      sequence,
      type,
      ...(actorId === undefined ? {} : { actorId }),
      at: occurredAt,
    });
  }
  return events;
};

/** The comments body: `{ comments: [...] }`. */
const readComments = (payload: unknown): MissionControlComment[] | undefined => {
  if (!isObject(payload)) {
    return undefined;
  }
  const rows = asArray(payload.comments);
  if (rows === undefined) {
    return undefined;
  }
  const comments: MissionControlComment[] = [];
  for (const row of rows) {
    if (!isObject(row)) {
      return undefined;
    }
    const commentId = field(row, "commentId");
    const anchorState = oneOf(row.anchorState, ANCHOR_STATES);
    const authorId = field(row, "createdBy");
    // A comment body may be empty by design (the contract's minimum is 1, but a
    // client must not refuse the whole surface over one blank remark), so it is
    // read as a string even when it is empty.
    const body = typeof row.body === "string" ? row.body : undefined;
    if (commentId === undefined || anchorState === undefined || authorId === undefined) {
      return undefined;
    }
    if (body === undefined) {
      return undefined;
    }
    comments.push({
      commentId,
      anchorState,
      authorId,
      body,
      resolved: row.resolvedAt !== undefined,
    });
  }
  return comments;
};

/** The presence body: `{ presence: [...] }`. */
const readPresence = (payload: unknown): MissionControlPresence[] | undefined => {
  if (!isObject(payload)) {
    return undefined;
  }
  const rows = asArray(payload.presence);
  if (rows === undefined) {
    return undefined;
  }
  const leases: MissionControlPresence[] = [];
  for (const row of rows) {
    if (!isObject(row)) {
      return undefined;
    }
    const userId = field(row, "userId");
    const expiresAt = field(row, "expiresAt");
    if (userId === undefined || expiresAt === undefined) {
      return undefined;
    }
    const path = row.path === undefined ? undefined : field(row, "path");
    if (row.path !== undefined && path === undefined) {
      return undefined;
    }
    if (path !== undefined && !repoRelativePathSchema.safeParse(path).success) {
      return undefined;
    }
    leases.push({
      userId: userId as UserId,
      ...(path === undefined ? {} : { path }),
      expiresAt,
    });
  }
  return leases;
};

/**
 * Decode the route bodies into a snapshot.
 *
 * An absent route is an empty section rather than a malformed payload: a client
 * that has not fetched lanes yet has no lanes to show, which is different from a
 * lanes body it cannot read.
 */
export const missionControlFromWire = (
  payload: MissionControlWirePayload,
): MissionControlWireResult => {
  const view = payload.session === undefined ? undefined : readSession(payload.session);
  if (payload.session !== undefined && view === undefined) {
    return malformed;
  }

  const laneEvents = readLaneReplays(payload.laneEvents);
  if (laneEvents === undefined) {
    return malformed;
  }

  const lanes = payload.lanes === undefined ? [] : readLanes(payload.lanes, laneEvents);
  if (lanes === undefined) {
    return malformed;
  }
  const plan = payload.plan === undefined ? [] : readPlan(payload.plan);
  if (plan === undefined) {
    return malformed;
  }
  const activity = payload.activity === undefined ? [] : readActivity(payload.activity);
  if (activity === undefined) {
    return malformed;
  }
  const comments = payload.comments === undefined ? [] : readComments(payload.comments);
  if (comments === undefined) {
    return malformed;
  }
  const presence = payload.presence === undefined ? [] : readPresence(payload.presence);
  if (presence === undefined) {
    return malformed;
  }

  return {
    ok: true,
    snapshot: {
      access: payload.access,
      connection: payload.connection,
      at: payload.at,
      ...(view === undefined ? {} : { session: view.session }),
      participants: view?.participants ?? [],
      lanes,
      plan,
      activity,
      comments,
      presence,
    },
  };
};

/**
 * One lane's newest event, as a stream frame carries it.
 *
 * The shape is declared here rather than imported from the stream client for a
 * structural reason: this is the adapter's own input contract — a lane id, the
 * registry's status label read in the same poll, and the stored record. The
 * client's frame type carries transport concerns (frame id, event name) that
 * cannot reach a row, so the composition adapts one to the other at the seam
 * instead of this file learning about sockets.
 */
export type MissionControlLaneChange = {
  readonly laneId: LaneId;
  readonly agentStatus: MissionControlAgentStatus;
  readonly event: LaneEventRecord;
};

/**
 * Apply one lane's change to an already-built snapshot.
 *
 * WHY THIS EXISTS
 *
 * `missionControlFromWire` assembles a whole snapshot from route bodies. A live
 * stream frame is one event for one lane, and re-reading every route to show it
 * would be the polling this surface is trying to stop doing. This is the seam:
 * the frame lands on the snapshot that is already painted, and the presentation
 * is derived again from the changed snapshot.
 *
 * WHY IT REUSES THE READ PATH'S PROJECTION
 *
 * `projectLaneEvent` is the same function `lastLaneEvent` calls, so the row's
 * `lastEvent` is identical whether it came from a replay page or a frame. The
 * description, tooltip, `ending` and next action are all derived downstream from
 * `agentState` and `lastEvent` (`laneEnding`, `laneRows`), so they move because
 * the snapshot moved — not because anything here formats a row.
 *
 * WHAT IT REFUSES
 *
 * A lane this surface does not show is ignored: a frame about it cannot move a
 * row. A `laneSequence` at or below the one already applied is dropped and the
 * same object is returned, so a duplicate frame is free to detect by identity.
 * `coordinationState` and `at` are never touched — the stream carries no
 * coordination decision, and an agent event must not imply one (ADR-0009 §4).
 */
export const applyLaneChange = (
  snapshot: MissionControlSnapshot,
  change: MissionControlLaneChange,
): MissionControlSnapshot => {
  const lane = snapshot.lanes.find((candidate) => candidate.laneId === change.laneId);
  if (lane === undefined) {
    return snapshot;
  }
  if (change.event.laneSequence <= (lane.lastEvent?.laneSequence ?? 0)) {
    return snapshot;
  }
  return {
    ...snapshot,
    lanes: snapshot.lanes.map((candidate) =>
      candidate.laneId !== change.laneId
        ? candidate
        : {
            ...candidate,
            agentState: change.event.agentState,
            agentStatus: change.agentStatus,
            lastEvent: projectLaneEvent(change.event),
            ...(change.event.type === "browser_activity" && change.event.browserActivity !== undefined
              ? { browserActivity: change.event.browserActivity }
              : {}),
          },
    ),
  };
};
