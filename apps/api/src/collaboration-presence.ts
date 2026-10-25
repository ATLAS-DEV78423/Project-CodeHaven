import {
  PRESENCE_MAX_LEASES,
  PRESENCE_MAX_TTL_MS,
  PRESENCE_MIN_TTL_MS,
  PRESENCE_TTL_MS,
  type PresenceLease,
  repoRelativePathSchema,
  type SessionId,
  sessionIdSchema,
} from "@codehaven/contracts";
import { allowedFor, type ServiceActor } from "./authorization.ts";
import type { MembershipPort, PresencePort, SessionPort } from "./ports.ts";

/**
 * The presence service: who is here, and for how much longer.
 *
 * WHY THIS IS A SEPARATE SURFACE FROM THE ACTIVITY LOG
 *
 * Presence changes on a heartbeat and expires on its own; the log changes on a
 * decision and never expires. Putting heartbeats in the log would make the
 * cheapest, most frequent signal in the system into history — and would advance
 * every subscriber's cursor for a reason nobody cares about. So presence has its
 * own store, its own routes and its own read, and **this file never touches
 * `ActivityPort`**. That is the "distinct from durable activity" half of the
 * criterion, and it is enforced by there being no way to write to the log from
 * here.
 *
 * WHY PRESENCE IS POLLED RATHER THAN PUSHED
 *
 * The roadmap's own rule applies: do not broadcast what an identifier plus a
 * refetch can carry. A presence list is a handful of ids, a path and two
 * timestamps; a client that already holds an SSE connection can refetch it on a
 * timer, and the durable stream stays what it is — a cursor over events that
 * happened. A push channel for presence would also have to answer "push to
 * whom", which is a subscription registry this checkpoint does not have.
 *
 * WHAT AUTHORIZES WHAT
 *
 * Publishing is `workspace.read` — the matrix's action for "you may see here",
 * not a mutation of shared state, because announcing yourself is a statement
 * about yourself. Reading is the same action. A session-scoped channel adds the
 * fact that matters: you must be a live PARTICIPANT of the session to announce
 * yourself inside it, which is what makes a session channel private rather than
 * merely workspace-scoped.
 *
 * There is no `presence.*` action and this file does not invent one: the
 * vocabulary in `actions.ts` is closed, and being present is not something a
 * role grants.
 *
 * WHAT IT MAY CARRY
 *
 * A user id, a session id, a repository-relative path and two timestamps. No
 * prompt, no task description, no diff, no transcript. `presencePublishSchema`
 * has no field for one, so a caller cannot send it and this service could not
 * store it if they did.
 */

export type PresenceRejection =
  | "forbidden"
  | "not_found"
  /** The session exists, but the caller is not in it. */
  | "not_a_participant"
  | "invalid";

export type PresenceOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: PresenceRejection };

export type PublishPresenceInput = ServiceActor & {
  readonly sessionId?: SessionId;
  /** The file the caller is looking at. Identifiers only — see the header. */
  readonly path?: string;
  /** Clamped to [PRESENCE_MIN_TTL_MS, PRESENCE_MAX_TTL_MS]; absent means the default. */
  readonly ttlMs?: number;
};

export type ListPresenceInput = ServiceActor & { readonly sessionId?: SessionId };

export type CollaborationPresenceService = {
  readonly publish: (input: PublishPresenceInput) => Promise<PresenceOutcome<PresenceLease>>;
  readonly list: (input: ListPresenceInput) => Promise<PresenceOutcome<readonly PresenceLease[]>>;
};

export type CollaborationPresenceServiceOptions = {
  readonly presence: PresencePort;
  readonly sessions: SessionPort;
  readonly memberships: MembershipPort;
  readonly now: () => Date;
};

const ok = <T>(value: T): PresenceOutcome<T> => ({ ok: true, value });
const refuse = <T>(reason: PresenceRejection): PresenceOutcome<T> => ({ ok: false, reason });

/**
 * A lease duration, clamped rather than refused.
 *
 * A client asking for an hour gets five minutes, because the answer to "keep me
 * here for an hour" is "you are here for five minutes, renew it" — the ceiling
 * is the design. A client asking for nothing gets the default. Neither is an
 * error, and neither can make presence durable.
 */
const leaseDuration = (ttlMs: number | undefined): number =>
  Math.min(Math.max(ttlMs ?? PRESENCE_TTL_MS, PRESENCE_MIN_TTL_MS), PRESENCE_MAX_TTL_MS);

export const createCollaborationPresenceService = (
  options: CollaborationPresenceServiceOptions,
): CollaborationPresenceService => {
  const { presence, sessions, memberships } = options;
  const nowIso = (): string => options.now().toISOString();

  const allowed = (input: ServiceActor): Promise<boolean> =>
    allowedFor(memberships, input, "workspace.read", "workspace");

  const sessionIdOf = (value: SessionId | undefined): SessionId | undefined =>
    value !== undefined && sessionIdSchema.safeParse(value).success ? value : undefined;

  const publish = async (input: PublishPresenceInput): Promise<PresenceOutcome<PresenceLease>> => {
    if (!(await allowed(input))) {
      return refuse("forbidden");
    }
    if (input.path !== undefined && !repoRelativePathSchema.safeParse(input.path).success) {
      return refuse("invalid");
    }
    if (input.ttlMs !== undefined && (!Number.isInteger(input.ttlMs) || input.ttlMs < 1)) {
      return refuse("invalid");
    }
    if (input.sessionId !== undefined && sessionIdOf(input.sessionId) === undefined) {
      return refuse("invalid");
    }

    if (input.sessionId !== undefined) {
      const session = await sessions.findSession(input.workspaceId, input.sessionId);
      if (session === undefined) {
        return refuse("not_found");
      }
      // A member who is not in the session cannot announce themselves inside it.
      // That is the whole of "a private session channel": the workspace role is
      // necessary and not sufficient.
      const participant = await sessions.findParticipant(
        input.workspaceId,
        input.sessionId,
        input.actorUserId,
      );
      if (participant === undefined || participant.removedAt !== undefined) {
        return refuse("not_a_participant");
      }
    }

    const seenAt = nowIso();
    const lease: PresenceLease = {
      userId: input.actorUserId,
      ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
      ...(input.path === undefined ? {} : { path: input.path }),
      seenAt,
      expiresAt: new Date(Date.parse(seenAt) + leaseDuration(input.ttlMs)).toISOString(),
    };
    const stored = await presence.touch({
      workspaceId: input.workspaceId,
      userId: input.actorUserId,
      ...(lease.sessionId === undefined ? {} : { sessionId: lease.sessionId }),
      ...(lease.path === undefined ? {} : { path: lease.path }),
      seenAt: lease.seenAt,
      expiresAt: lease.expiresAt,
    });
    return ok({
      userId: stored.userId,
      ...(stored.sessionId === undefined ? {} : { sessionId: stored.sessionId }),
      ...(stored.path === undefined ? {} : { path: stored.path }),
      seenAt: stored.seenAt,
      expiresAt: stored.expiresAt,
    });
  };

  const list = async (
    input: ListPresenceInput,
  ): Promise<PresenceOutcome<readonly PresenceLease[]>> => {
    if (!(await allowed(input))) {
      return refuse("forbidden");
    }
    if (input.sessionId !== undefined && sessionIdOf(input.sessionId) === undefined) {
      return refuse("invalid");
    }
    if (input.sessionId !== undefined) {
      // An unknown session is `not_found` rather than an empty list, so a client
      // can tell "nobody is here" from "that session is not here".
      const session = await sessions.findSession(input.workspaceId, input.sessionId);
      if (session === undefined) {
        return refuse("not_found");
      }
    }

    const leases = await presence.list(input.workspaceId, {
      at: nowIso(),
      ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
      limit: PRESENCE_MAX_LEASES,
    });
    return ok(
      leases.map((lease) => ({
        userId: lease.userId,
        ...(lease.sessionId === undefined ? {} : { sessionId: lease.sessionId }),
        ...(lease.path === undefined ? {} : { path: lease.path }),
        seenAt: lease.seenAt,
        expiresAt: lease.expiresAt,
      })),
    );
  };

  return { publish, list };
};
