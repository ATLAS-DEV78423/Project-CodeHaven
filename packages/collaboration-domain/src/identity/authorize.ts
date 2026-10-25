import type { UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import {
  AUTHORIZABLE_RESOURCE_KINDS,
  type AuthorizableResourceKind,
  WORKSPACE_ACTION_MATRIX,
  type WorkspaceAction,
} from "./actions.ts";

/** Who is asking, and what the workspace currently says about them. */
export type AuthorizationActor = {
  readonly userId: UserId;
  readonly role: WorkspaceRole;
  readonly workspaceId: WorkspaceId;
  /** Present when the membership has been removed; the value is when. */
  readonly removedAt?: string;
};

/** What the action is being performed on. */
export type AuthorizationResource = {
  readonly kind: AuthorizableResourceKind;
  readonly workspaceId: WorkspaceId;
};

export type AuthorizationDenialCode =
  | "removed"
  | "cross_workspace"
  | "unknown_action"
  | "unknown_resource"
  | "insufficient_role";

export type AuthorizationDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: AuthorizationDenialCode };

const ALLOWED: AuthorizationDecision = { allowed: true };

const deny = (code: AuthorizationDenialCode): AuthorizationDecision => ({ allowed: false, code });

const isKnownResourceKind = (kind: string): kind is AuthorizableResourceKind =>
  (AUTHORIZABLE_RESOURCE_KINDS as readonly string[]).includes(kind);

// `Object.hasOwn` rather than a plain lookup: an action named `toString` must
// read as unknown, not inherit a function from the prototype.
const rolesFor = (action: string): readonly WorkspaceRole[] | undefined =>
  Object.hasOwn(WORKSPACE_ACTION_MATRIX, action)
    ? WORKSPACE_ACTION_MATRIX[action as WorkspaceAction]
    : undefined;

/**
 * The authorization seam: one decision, no side effects, no I/O.
 *
 * The checks run in a fixed order because the order is the policy:
 *
 * 1. Removal beats everything. A revoked membership cannot be rescued by a
 *    stale role, a matching workspace, or an action nobody defined.
 * 2. An unrecognised resource kind is a caller bug and is refused before
 *    anything else can read as an allow.
 * 3. Tenant isolation comes before the action check, so a caller from another
 *    workspace learns nothing about what exists there — not even whether the
 *    action is one this platform has.
 * 4. Only then is the action looked up. An action outside the matrix is denied
 *    rather than defaulted, and a role outside the matrix matches no entry.
 */
export const authorize = (
  actor: AuthorizationActor,
  action: WorkspaceAction,
  resource: AuthorizationResource,
): AuthorizationDecision => {
  if (actor.removedAt !== undefined) {
    return deny("removed");
  }

  if (!isKnownResourceKind(resource.kind)) {
    return deny("unknown_resource");
  }

  if (actor.workspaceId !== resource.workspaceId) {
    return deny("cross_workspace");
  }

  const roles = rolesFor(action);
  if (roles === undefined) {
    return deny("unknown_action");
  }

  return roles.includes(actor.role) ? ALLOWED : deny("insufficient_role");
};
