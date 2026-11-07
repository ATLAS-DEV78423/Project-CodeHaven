import type { WorkspaceRole } from "@codehaven/contracts";

/**
 * Every action `authorize` understands.
 *
 * The vocabulary is closed: an action outside this union is denied with
 * `unknown_action`, never mapped onto a default role.
 */
export type WorkspaceAction =
  | "workspace.read"
  | "workspace.update"
  | "workspace.delete"
  | "invite.create"
  | "invite.revoke"
  | "member.read"
  | "member.remove"
  | "member.role.update"
  | "session.create"
  | "session.read"
  | "session.update"
  | "session.end"
  | "plan.read"
  | "plan.update"
  | "comment.create"
  | "comment.read"
  | "memory.read"
  | "memory.propose"
  | "memory.approve"
  | "memory.archive"
  | "activity.read"
  | "snapshot.read"
  | "snapshot.publish"
  | "snapshot.review"
  | "snapshot.apply";

/**
 * The kinds of resource an action can be checked against.
 *
 * The runtime list and the type are one declaration so a kind cannot exist in
 * one and be missing from the other.
 */
export const AUTHORIZABLE_RESOURCE_KINDS = [
  "workspace",
  "invite",
  "member",
  "session",
  "plan",
  "comment",
  "memory",
  "activity",
  "snapshot",
] as const;

export type AuthorizableResourceKind = (typeof AUTHORIZABLE_RESOURCE_KINDS)[number];

const ALL_ROLES = [
  "owner",
  "editor",
  "commenter",
  "viewer",
] as const satisfies readonly WorkspaceRole[];
const OWNER = ["owner"] as const satisfies readonly WorkspaceRole[];
const OWNER_AND_EDITOR = ["owner", "editor"] as const satisfies readonly WorkspaceRole[];
const NOT_VIEWER = ["owner", "editor", "commenter"] as const satisfies readonly WorkspaceRole[];

/**
 * The role/action matrix.
 *
 * Each action names the roles that may perform it rather than a minimum role,
 * so the table stays the authority: an action an editor may not perform but a
 * commenter may would still be expressible, and `owner` is written out rather
 * than inferred from an ordering assumption.
 *
 * Approval-shaped actions (`memory.approve`, `memory.archive`, `member.*`,
 * `invite.*`, `workspace.update`, `workspace.delete`) are owner-only: an agent
 * proposes memory, a human settles it, and only the owner changes the
 * membership that grants access in the first place.
 */
export const WORKSPACE_ACTION_MATRIX: Readonly<Record<WorkspaceAction, readonly WorkspaceRole[]>> =
  {
    "workspace.read": ALL_ROLES,
    "workspace.update": OWNER,
    "workspace.delete": OWNER,

    "invite.create": OWNER,
    "invite.revoke": OWNER,

    "member.read": ALL_ROLES,
    "member.remove": OWNER,
    "member.role.update": OWNER,

    "session.create": OWNER_AND_EDITOR,
    "session.read": ALL_ROLES,
    "session.update": OWNER_AND_EDITOR,
    "session.end": OWNER_AND_EDITOR,

    "plan.read": ALL_ROLES,
    "plan.update": OWNER_AND_EDITOR,

    "comment.create": NOT_VIEWER,
    "comment.read": ALL_ROLES,

    "memory.read": ALL_ROLES,
    "memory.propose": NOT_VIEWER,
    "memory.approve": OWNER,
    "memory.archive": OWNER,

    "activity.read": ALL_ROLES,

    "snapshot.read": ALL_ROLES,
    "snapshot.publish": OWNER_AND_EDITOR,
    "snapshot.review": OWNER_AND_EDITOR,
    "snapshot.apply": OWNER_AND_EDITOR,
  };
