import type { AuthorizableResourceKind } from "@codehaven/collaboration-domain";
import {
  type AuthorizationActor,
  authorize,
  type WorkspaceAction,
} from "@codehaven/collaboration-domain";
import type { UserId, WorkspaceId } from "@codehaven/contracts";
import type { MembershipPort } from "./ports.ts";

/**
 * Authorizing against the caller's LIVE membership.
 *
 * One implementation, because the alternative is what this repository already
 * paid for once: two copies of an authorization rule that drift until the one
 * in the hot path is the permissive one. The session and plan services both go
 * through here, and so will the activity and transport work in D4 and D5.
 *
 * WHY LIVE, AND NOT A SNAPSHOT
 *
 * The device row's `role` was written when the device was bound to the
 * workspace, and it never moves. Authorizing from it means a member demoted
 * from editor to viewer keeps their permissions until they sign in again — and
 * on a long-lived stream they may never sign in again.
 *
 * So every operation resolves the membership row and authorizes against the role
 * it carries now. The cost is one indexed lookup per call.
 *
 * `authenticate` resolves it too, for the same reason, so the middleware and
 * the services read the same row by the same code. A second copy of the rule in
 * either place is how the two would drift.
 */

/** The caller, as a service takes them: an id and the workspace acted in. Never a role. */
export type ServiceActor = {
  readonly actorUserId: UserId;
  readonly workspaceId: WorkspaceId;
};

/**
 * The live membership, projected as the domain's actor.
 *
 * `undefined` when there is no membership at all. A REMOVED membership is not
 * `undefined`: it is an actor carrying `removedAt`, which `authorize` denies with
 * `removed` before it reads the role. Collapsing the two would lose the
 * distinction between "never a member" and "revoked" — both end in a refusal,
 * but only one is a revocation, and only one should look like a bug.
 */
export const resolveLiveActor = async (
  memberships: MembershipPort,
  actor: ServiceActor,
): Promise<AuthorizationActor | undefined> => {
  const membership = await memberships.findMembership(actor.actorUserId, actor.workspaceId);
  if (membership === undefined) {
    return undefined;
  }
  return {
    userId: actor.actorUserId,
    workspaceId: actor.workspaceId,
    role: membership.role,
    ...(membership.removedAt === undefined ? {} : { removedAt: membership.removedAt }),
  };
};

/**
 * Resolve the caller and check one action against one resource kind.
 *
 * The workspace id comes from the request rather than from the resource row, so
 * the tenant check happens before any row is read: a caller naming a session in
 * a workspace they do not belong to is refused without the store being asked
 * whether that session exists.
 *
 * `false` covers every denial — no membership, a removed membership, the wrong
 * workspace, a role the matrix does not grant. The caller turns all of them into
 * one `forbidden`, so the response never says which.
 */
export const allowedFor = async (
  memberships: MembershipPort,
  actor: ServiceActor,
  action: WorkspaceAction,
  kind: AuthorizableResourceKind,
): Promise<boolean> => {
  const resolved = await resolveLiveActor(memberships, actor);
  if (resolved === undefined) {
    return false;
  }
  return authorize(resolved, action, { kind, workspaceId: actor.workspaceId }).allowed;
};
