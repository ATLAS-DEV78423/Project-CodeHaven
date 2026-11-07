import {
  createSession as createSessionRecord,
  hasPrivateKey,
} from "@codehaven/collaboration-domain";
import {
  agentCapabilitiesSchema,
  type LaneId,
  laneIdSchema,
  laneWorktreeMetadataSchema,
  providerIdSchema,
  type SessionId,
  sessionIdSchema,
  type UserId,
} from "@codehaven/contracts";
import type { AuditRecorder } from "./audit.ts";
import { allowedFor, type ServiceActor } from "./authorization.ts";
import type {
  LaneAgentStatus,
  LanePort,
  MembershipPort,
  SessionPort,
  StoredLane,
  StoredSession,
  StoredSessionParticipant,
} from "./ports.ts";

/**
 * The session and lane service: the only place a session is created, joined,
 * ended, or has a lane attached to it.
 *
 * WHY AUTHORIZATION LIVES HERE AND NOT IN THE ROUTE
 *
 * CP2 put `authorize` in each route. That works while a route is the only way
 * in. It stops working the moment a second entry point appears — and D5 adds
 * one: an SSE subscription resolves the same sessions from a long-lived
 * connection, and the desktop client will eventually reach them through the
 * bridge. A check in the route would have to be repeated at every entry point,
 * and a single omission is a silent hole that no test of the other entry point
 * would catch.
 *
 * So every operation below authorizes for itself, and a route that calls this
 * service does not authorize again. A route's job is to authenticate the caller
 * and shape the response.
 *
 * WHY THE ROLE IS READ FROM THE MEMBERSHIP, NOT FROM THE ACTOR
 *
 * The actor's role is a snapshot of what the session was bound with, and a
 * snapshot is not what a member holds now. A member demoted from editor to
 * viewer would keep creating sessions until they signed in again, and on a
 * long-lived stream they might never sign in again.
 *
 * The rule this service enforces — "session membership can never exceed
 * workspace permission" — is therefore checked against the LIVE membership on
 * every operation, not against the token. The cost is one indexed lookup per
 * call; the benefit is that a revocation or a demotion is effective on the very
 * next mutation, which is the property CP2's exit gate claims for the API and
 * which a session service must not quietly weaken.
 *
 * The service resolves that membership for itself rather than trusting a role
 * the caller brought, so it holds even where the actor is built by a path this
 * file cannot see.
 *
 * A caller cannot supply a role anywhere in this file. `AddParticipantInput`
 * has no role field, and the participant's `joinedAsRole` is read from their
 * membership. There is no shape a caller could use to grant a session role
 * above the workspace role behind it, which is a stronger guarantee than
 * comparing two values and refusing the larger.
 */

/** Why an operation was refused. Mapped to a wire code by the route, not here. */
export type SessionRejection =
  | "forbidden"
  | "not_found"
  /** The id is already taken, or the row is already live. Actionable: pick another id. */
  | "already_exists"
  /** The session's state refuses this change. Actionable: do not retry, re-read. */
  | "conflict"
  | "invalid"
  | "session_closed"
  | "not_a_participant";

export type SessionOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: SessionRejection };

/** A session together with who is in it. */
export type SessionView = {
  readonly session: StoredSession;
  readonly participants: readonly StoredSessionParticipant[];
};

/**
 * The caller, as this service takes them.
 *
 * Only an id and the workspace being acted in — never a role. The role is
 * resolved here, from the membership store, so a caller has no way to assert
 * one.
 */
export type SessionActor = ServiceActor;

export type SessionRef = SessionActor & { readonly sessionId: SessionId };

export type CreateSessionInput = SessionActor & {
  readonly sessionId: SessionId;
  readonly goal: string;
  readonly baseCommit: string;
};

export type AddParticipantInput = SessionRef & {
  /** Who is being added. Their role comes from their membership, not from this. */
  readonly targetUserId: UserId;
};

export type JoinLaneInput = SessionRef & {
  readonly laneId: LaneId;
  readonly providerId: string;
  readonly capabilities: unknown;
};

export type LaneRef = SessionRef & { readonly laneId: LaneId };

export type AgentStatusInput = LaneRef & { readonly status: string };

export type AttachLaneWorktreeInput = LaneRef & { readonly metadata: unknown };

export type CollaborationSessionService = {
  readonly createSession: (input: CreateSessionInput) => Promise<SessionOutcome<SessionView>>;
  readonly listSessions: (input: SessionActor) => Promise<SessionOutcome<readonly StoredSession[]>>;
  readonly readSession: (input: SessionRef) => Promise<SessionOutcome<SessionView>>;
  readonly endSession: (input: SessionRef) => Promise<SessionOutcome<SessionView>>;
  readonly addParticipant: (input: AddParticipantInput) => Promise<SessionOutcome<SessionView>>;
  readonly removeParticipant: (input: AddParticipantInput) => Promise<SessionOutcome<SessionView>>;
  readonly joinLane: (input: JoinLaneInput) => Promise<SessionOutcome<StoredLane>>;
  readonly leaveLane: (input: LaneRef) => Promise<SessionOutcome<StoredLane>>;
  readonly setAgentStatus: (input: AgentStatusInput) => Promise<SessionOutcome<StoredLane>>;
  readonly attachLaneWorktree: (
    input: AttachLaneWorktreeInput,
  ) => Promise<SessionOutcome<StoredLane>>;
  readonly readLanes: (input: SessionRef) => Promise<SessionOutcome<readonly StoredLane[]>>;
};

export type CollaborationSessionServiceOptions = {
  readonly sessions: SessionPort;
  readonly lanes: LanePort;
  readonly memberships: MembershipPort;
  readonly audit: AuditRecorder;
  readonly now: () => Date;
};

const ok = <T>(value: T): SessionOutcome<T> => ({ ok: true, value });
const refuse = <T>(reason: SessionRejection): SessionOutcome<T> => ({ ok: false, reason });

const AGENT_STATUSES: readonly LaneAgentStatus[] = ["idle", "working", "waiting", "interrupted"];

const isAgentStatus = (value: string): value is LaneAgentStatus =>
  (AGENT_STATUSES as readonly string[]).includes(value);

export const createCollaborationSessionService = (
  options: CollaborationSessionServiceOptions,
): CollaborationSessionService => {
  const { sessions, lanes, memberships, audit } = options;
  const nowIso = (): string => options.now().toISOString();

  /**
   * Resolve the live actor and check one action.
   *
   * Both halves live in `authorization.ts` rather than here, because the plan
   * service needs exactly the same pair and two copies of an authorization rule
   * is how one of them ends up permissive.
   */
  const allowed = (
    input: SessionActor,
    action: "session.create" | "session.read" | "session.update" | "session.end",
  ): Promise<boolean> => allowedFor(memberships, input, action, "session");

  /** The session, or a refusal that does not distinguish absent from foreign. */
  const openSession = async (input: SessionRef): Promise<SessionOutcome<StoredSession>> => {
    const session = await sessions.findSession(input.workspaceId, input.sessionId);
    if (session === undefined) {
      return refuse("not_found");
    }
    return ok(session);
  };

  const view = async (session: StoredSession): Promise<SessionView> => ({
    session,
    participants: await sessions.listParticipants(session.workspaceId, session.sessionId),
  });

  const requireOpen = (session: StoredSession): SessionOutcome<StoredSession> =>
    session.state === "open" ? ok(session) : refuse("session_closed");

  const createSession = async (input: CreateSessionInput): Promise<SessionOutcome<SessionView>> => {
    if (!(await allowed(input, "session.create"))) {
      return refuse("forbidden");
    }
    if (!sessionIdSchema.safeParse(input.sessionId).success) {
      return refuse("invalid");
    }
    const membership = await memberships.findMembership(input.actorUserId, input.workspaceId);
    if (membership === undefined || membership.removedAt !== undefined) {
      // Unreachable through `allowed` — a removed membership is denied there —
      // but the role this record needs comes from this row, so the read is not
      // optional and its absence is refused rather than defaulted.
      return refuse("forbidden");
    }

    // The domain validates the goal, the base commit and the principal set, in
    // that order. Reusing it rather than re-stating the rules here is what keeps
    // "a session is valid" a single definition.
    const record = createSessionRecord(
      {
        workspaceId: input.workspaceId,
        sessionId: input.sessionId,
        goal: input.goal,
        baseCommit: input.baseCommit,
        principals: [{ userId: input.actorUserId, role: membership.role }],
      },
      nowIso,
    );
    if (record.status === "rejected") {
      return refuse("invalid");
    }

    const at = record.value.createdAt;
    const session: StoredSession = {
      sessionId: record.value.sessionId,
      workspaceId: record.value.workspaceId,
      goal: record.value.goal,
      baseCommit: record.value.baseCommit,
      state: "open",
      createdBy: input.actorUserId,
      createdAt: at,
    };

    // One call, because the port will not write a session without its creator:
    // the two rows land together or not at all. `false` means the id is already
    // taken, which is a conflict the caller can act on — a read-then-write here
    // would let two concurrent creates both pass the read.
    if (
      !(await sessions.createSession(session, {
        sessionId: session.sessionId,
        workspaceId: session.workspaceId,
        userId: input.actorUserId,
        joinedAsRole: membership.role,
        joinedAt: at,
      }))
    ) {
      return refuse("already_exists");
    }
    await audit.record({
      workspaceId: session.workspaceId,
      actorUserId: input.actorUserId,
      action: "session.create",
      targetType: "session",
      targetId: session.sessionId,
      // Ids and counts only: the goal is a caller's sentence and does not
      // belong in an audit row any more than an invite token does.
      metadata: { baseCommit: session.baseCommit },
    });
    return ok(await view(session));
  };

  const listSessions = async (
    input: SessionActor,
  ): Promise<SessionOutcome<readonly StoredSession[]>> => {
    if (!(await allowed(input, "session.read"))) {
      return refuse("forbidden");
    }
    return ok(await sessions.listSessions(input.workspaceId));
  };

  const readSession = async (input: SessionRef): Promise<SessionOutcome<SessionView>> => {
    if (!(await allowed(input, "session.read"))) {
      return refuse("forbidden");
    }
    const found = await openSession(input);
    if (!found.ok) {
      return found;
    }
    return ok(await view(found.value));
  };

  const endSession = async (input: SessionRef): Promise<SessionOutcome<SessionView>> => {
    if (!(await allowed(input, "session.end"))) {
      return refuse("forbidden");
    }
    const found = await openSession(input);
    if (!found.ok) {
      return found;
    }
    // Idempotent at the port: ending an ended session is a success, so a client
    // that retries after a dropped response does not see a conflict for work
    // that already happened.
    const closed = await sessions.closeSession(input.workspaceId, input.sessionId, nowIso());
    if (closed === undefined) {
      return refuse("not_found");
    }
    await audit.record({
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      action: "session.end",
      targetType: "session",
      targetId: input.sessionId,
    });
    // Lanes are deliberately untouched. Ending a session stops new lanes from
    // joining and stops new plan work; what an existing lane may still do is the
    // coordination engine's decision, and it is the only writer of
    // `coordinationState`. Releasing claims here would be a second authority.
    return ok(await view(closed));
  };

  const addParticipant = async (
    input: AddParticipantInput,
  ): Promise<SessionOutcome<SessionView>> => {
    if (!(await allowed(input, "session.update"))) {
      return refuse("forbidden");
    }
    const found = await openSession(input);
    if (!found.ok) {
      return found;
    }
    const open = requireOpen(found.value);
    if (!open.ok) {
      return open;
    }

    // The target must be a live member of THIS workspace. A stranger and a
    // removed member are the same answer — `not_found` — so this cannot be used
    // to probe which user ids exist.
    const targetMembership = await memberships.findMembership(
      input.targetUserId,
      input.workspaceId,
    );
    if (targetMembership === undefined || targetMembership.removedAt !== undefined) {
      return refuse("not_found");
    }

    // No read-then-check: the port's insert reports whether a live row already
    // existed, which is the same answer without the race between the two.
    if (
      !(await sessions.addParticipant({
        sessionId: input.sessionId,
        workspaceId: input.workspaceId,
        userId: input.targetUserId,
        // Read from the membership, never from the request. This is the whole of
        // "a session role cannot exceed the workspace role": there is no input
        // field to carry a larger one.
        joinedAsRole: targetMembership.role,
        joinedAt: nowIso(),
      }))
    ) {
      return refuse("already_exists");
    }
    await audit.record({
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      action: "session.participant.add",
      targetType: "participant",
      targetId: input.targetUserId,
      metadata: { sessionId: input.sessionId, role: targetMembership.role },
    });
    return ok(await view(open.value));
  };

  const removeParticipant = async (
    input: AddParticipantInput,
  ): Promise<SessionOutcome<SessionView>> => {
    if (!(await allowed(input, "session.update"))) {
      return refuse("forbidden");
    }
    const found = await openSession(input);
    if (!found.ok) {
      return found;
    }
    const open = requireOpen(found.value);
    if (!open.ok) {
      return open;
    }
    const existing = await sessions.findParticipant(
      input.workspaceId,
      input.sessionId,
      input.targetUserId,
    );
    if (existing === undefined || existing.removedAt !== undefined) {
      return refuse("not_found");
    }
    await sessions.removeParticipant(
      input.workspaceId,
      input.sessionId,
      input.targetUserId,
      nowIso(),
    );
    await audit.record({
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      action: "session.participant.remove",
      targetType: "participant",
      targetId: input.targetUserId,
      metadata: { sessionId: input.sessionId },
    });
    return ok(await view(open.value));
  };

  const joinLane = async (input: JoinLaneInput): Promise<SessionOutcome<StoredLane>> => {
    // A lane runs an agent that can write code, so joining one is a session
    // UPDATE, not a read: owner or editor. The matrix has no `lane.*` action and
    // inventing one would widen a closed vocabulary for a distinction the
    // existing table already draws.
    if (!(await allowed(input, "session.update"))) {
      return refuse("forbidden");
    }
    // The private-payload guard runs before the schema checks, matching the
    // lane registry's ordering: a prompt or a transcript in the join input must
    // be refused as such, not reported as a malformed capability set.
    if (hasPrivateKey(input)) {
      return refuse("invalid");
    }
    if (!laneIdSchema.safeParse(input.laneId).success) {
      return refuse("invalid");
    }
    const provider = providerIdSchema.safeParse(input.providerId);
    if (!provider.success) {
      return refuse("invalid");
    }
    const capabilities = agentCapabilitiesSchema.safeParse(input.capabilities);
    if (!capabilities.success) {
      return refuse("invalid");
    }

    const found = await openSession(input);
    if (!found.ok) {
      return found;
    }
    const open = requireOpen(found.value);
    if (!open.ok) {
      return open;
    }

    // Two checks, not one: workspace permission says this person may act in the
    // session, and session membership says they are in it. The second is what
    // the domain's registry enforces, and dropping it here would let any editor
    // in the workspace attach a lane to a session they were never added to.
    const participant = await sessions.findParticipant(
      input.workspaceId,
      input.sessionId,
      input.actorUserId,
    );
    if (participant === undefined || participant.removedAt !== undefined) {
      return refuse("not_a_participant");
    }

    const lane: StoredLane = {
      laneId: input.laneId,
      workspaceId: input.workspaceId,
      sessionId: input.sessionId,
      actorId: input.actorUserId,
      providerId: provider.data,
      capabilities: capabilities.data,
      agentStatus: "idle",
      // The engine's column, set to its initial value and never moved here.
      coordinationState: "active",
      joinedAt: nowIso(),
    };
    // A lane id is claimed once, by one actor: a second actor naming it is a
    // conflict, which is what stops a join from taking over someone's lane.
    //
    // The claim's OWN actor re-joining is not a second claim. The client joins
    // the lane it is about to start, and that lane already exists — the one the
    // session list handed it — so a conflict here would make a start impossible
    // against every lane a person can see. The stored lane is returned unchanged:
    // a re-join does not rewrite the provider or the capabilities the first join
    // declared, and it does not reopen a lane that has left.
    const claimed = async (): Promise<SessionOutcome<StoredLane>> => {
      const existing = await lanes.findLane(input.workspaceId, input.laneId);
      if (existing === undefined) {
        return refuse("already_exists");
      }
      return existing.sessionId === input.sessionId && existing.actorId === input.actorUserId
        ? ok(existing)
        : refuse("already_exists");
    };
    if (!(await lanes.saveLane(lane))) {
      // The insert is still the decision: a lost race lands here, and the read
      // that follows answers with the rule rather than a second insert.
      return claimed();
    }
    return ok(lane);
  };

  const leaveLane = async (input: LaneRef): Promise<SessionOutcome<StoredLane>> => {
    if (!(await allowed(input, "session.update"))) {
      return refuse("forbidden");
    }
    const lane = await lanes.findLane(input.workspaceId, input.laneId);
    if (lane === undefined || lane.sessionId !== input.sessionId) {
      return refuse("not_found");
    }
    // Only the lane's own actor leaves it. An owner stopping someone else's
    // agent is a pause, which is the engine's operation and carries a
    // checkpoint; releasing another lane's claims is exactly what this service
    // must not be able to do.
    if (lane.actorId !== input.actorUserId) {
      return refuse("forbidden");
    }
    if (lane.leftAt !== undefined) {
      // Idempotent, like every other leave in this codebase.
      return ok(lane);
    }
    const left = await lanes.markLaneLeft(input.workspaceId, input.laneId, nowIso());
    return left === undefined ? refuse("not_found") : ok(left);
  };

  const setAgentStatus = async (input: AgentStatusInput): Promise<SessionOutcome<StoredLane>> => {
    if (!(await allowed(input, "session.update"))) {
      return refuse("forbidden");
    }
    if (!isAgentStatus(input.status)) {
      return refuse("invalid");
    }
    const lane = await lanes.findLane(input.workspaceId, input.laneId);
    if (lane === undefined || lane.sessionId !== input.sessionId) {
      return refuse("not_found");
    }
    if (lane.actorId !== input.actorUserId) {
      return refuse("forbidden");
    }
    if (lane.leftAt !== undefined) {
      return refuse("conflict");
    }
    const updated = await lanes.setLaneAgentStatus(
      input.workspaceId,
      input.laneId,
      input.status,
      nowIso(),
    );
    // The read above passed, so `undefined` here means the lane left between the
    // read and the write: the compare-and-set refused a stale heartbeat, which
    // is a conflict rather than a missing row.
    return updated === undefined ? refuse("conflict") : ok(updated);
  };

  const attachLaneWorktree = async (
    input: AttachLaneWorktreeInput,
  ): Promise<SessionOutcome<StoredLane>> => {
    if (!(await allowed(input, "session.update"))) {
      return refuse("forbidden");
    }
    const metadata = laneWorktreeMetadataSchema.safeParse(input.metadata);
    if (!metadata.success) {
      return refuse("invalid");
    }
    const lane = await lanes.findLane(input.workspaceId, input.laneId);
    if (lane === undefined || lane.sessionId !== input.sessionId) {
      return refuse("not_found");
    }
    if (lane.actorId !== input.actorUserId) {
      return refuse("forbidden");
    }
    if (lane.leftAt !== undefined) {
      return refuse("conflict");
    }
    const attached = await lanes.attachLaneWorktree(
      input.workspaceId,
      input.laneId,
      metadata.data,
      nowIso(),
    );
    if (attached === undefined) {
      return refuse("not_found");
    }
    return attached === "conflict" ? refuse("conflict") : ok(attached);
  };

  const readLanes = async (input: SessionRef): Promise<SessionOutcome<readonly StoredLane[]>> => {
    if (!(await allowed(input, "session.read"))) {
      return refuse("forbidden");
    }
    const found = await openSession(input);
    if (!found.ok) {
      return found;
    }
    return ok(await lanes.listLanes(input.workspaceId, input.sessionId));
  };

  return {
    createSession,
    listSessions,
    readSession,
    endSession,
    addParticipant,
    removeParticipant,
    joinLane,
    leaveLane,
    setAgentStatus,
    attachLaneWorktree,
    readLanes,
  };
};
