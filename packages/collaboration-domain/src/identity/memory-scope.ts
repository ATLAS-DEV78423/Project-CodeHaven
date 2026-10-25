import type { MemoryScope, UserId, WorkspaceRole } from "@codehaven/contracts";
import type { AuthorizationActor } from "./authorize.ts";

export type MemoryScopeOperation = "read" | "write";

export type MemoryScopeDecision =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly code: "insufficient_role" | "not_owner" | "unknown_scope" | "removed";
    };

const ALLOWED: MemoryScopeDecision = { allowed: true };

const deny = (
  code: "insufficient_role" | "not_owner" | "unknown_scope" | "removed",
): MemoryScopeDecision => ({
  allowed: false,
  code,
});

// Roles form a genuine order here: every shared scope grants a prefix of
// owner > editor > commenter > viewer, so "at least" is a rank comparison
// rather than a second table.
const ROLE_RANK: Readonly<Record<WorkspaceRole, number>> = {
  owner: 0,
  editor: 1,
  commenter: 2,
  viewer: 3,
};

// A role nobody defined has no rank, so it fails every threshold instead of
// landing on the last rung.
const hasRoleAtLeast = (role: WorkspaceRole, minimum: WorkspaceRole): boolean => {
  if (!Object.hasOwn(ROLE_RANK, role)) {
    return false;
  }
  return ROLE_RANK[role] <= ROLE_RANK[minimum];
};

const atLeast = (role: WorkspaceRole, minimum: WorkspaceRole): MemoryScopeDecision =>
  hasRoleAtLeast(role, minimum) ? ALLOWED : deny("insufficient_role");

const owns = (actor: AuthorizationActor, ownerUserId: UserId | undefined): MemoryScopeDecision =>
  ownerUserId !== undefined && actor.userId === ownerUserId ? ALLOWED : deny("not_owner");

/**
 * Which role may read or write a memory in a given scope.
 *
 * The owner is a separate parameter because a memory's owner is not part of
 * `AuthorizationActor`: `ownerUserId` is the user who owns the lane for
 * `agent_private`, and the user the memory belongs to for `user_private` and
 * `portable_user`. An agent acts as its owning user, so lane ownership is a
 * user comparison and never a role comparison. When the caller cannot name the
 * owner, the private scopes deny: an owner that cannot be proven is not an
 * owner.
 *
 * Removal is reported as `removed` so the client can show the access-revoked
 * state rather than a permission error.
 */
export const authorizeMemoryScope = (
  actor: AuthorizationActor,
  scope: MemoryScope,
  operation: MemoryScopeOperation,
  ownerUserId?: UserId,
): MemoryScopeDecision => {
  if (actor.removedAt !== undefined) {
    return deny("removed");
  }

  switch (scope) {
    // A lane's private memory belongs to the user who owns the lane: another
    // editor of the same workspace does not inherit it, and neither does the
    // workspace owner.
    case "agent_private":
      return owns(actor, ownerUserId);
    // A user-private memory never leaves its user, and the portable copy that
    // travels with them between workspaces keeps the same owner.
    case "user_private":
    case "portable_user":
      return owns(actor, ownerUserId);
    // A session is visible to everyone who can see the workspace, so every
    // member reads. Writing changes what other agents will consume, so it takes
    // the first role that may produce content at all: a commenter.
    case "session_shared":
      return atLeast(actor.role, operation === "read" ? "viewer" : "commenter");
    // Workspace memory is the durable team record: everyone reads it, an editor
    // writes it, and the owner is an editor by the same rule.
    case "workspace_shared":
      return atLeast(actor.role, operation === "read" ? "viewer" : "editor");
    // A scope nobody defined carries no rule, so it carries no access.
    default:
      return deny("unknown_scope");
  }
};
