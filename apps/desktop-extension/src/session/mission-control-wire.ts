import type { LaneId, PlanStepId, SessionId, UserId, WorkspaceRole } from "@codehaven/contracts";
import type {
  MissionControlAccess,
  MissionControlActivity,
  MissionControlAgentStatus,
  MissionControlAnchorState,
  MissionControlComment,
  MissionControlConnection,
  MissionControlCoordinationState,
  MissionControlLane,
  MissionControlParticipant,
  MissionControlPlanState,
  MissionControlPlanStep,
  MissionControlPresence,
  MissionControlSession,
  MissionControlSessionState,
  MissionControlSnapshot,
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

/** The lanes body: `{ lanes: [...] }`. */
const readLanes = (payload: unknown): MissionControlLane[] | undefined => {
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
    const agentStatus = oneOf(row.agentStatus, AGENT_STATUSES);
    const coordinationState = oneOf(row.coordinationState, COORDINATION_STATES);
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
    lanes.push({
      laneId: laneId as LaneId,
      actorId,
      providerId,
      agentStatus,
      coordinationState,
      ...(leftAt === undefined ? {} : { leftAt }),
    });
  }
  return lanes;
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

  const lanes = payload.lanes === undefined ? [] : readLanes(payload.lanes);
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
