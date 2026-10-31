import assert from "node:assert/strict";
import test from "node:test";
import type { UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import type { AuthorizableResourceKind, WorkspaceAction } from "../src/identity/actions.ts";
import {
  type AuthorizationActor,
  type AuthorizationResource,
  authorize,
} from "../src/identity/authorize.ts";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111" as WorkspaceId;
const OTHER_WORKSPACE_ID = "99999999-9999-4999-8999-999999999999" as WorkspaceId;
const USER_ID = "22222222-2222-4222-8222-222222222222" as UserId;

const ROLES = [
  "owner",
  "editor",
  "commenter",
  "viewer",
] as const satisfies readonly WorkspaceRole[];

const READS = [
  "workspace.read",
  "member.read",
  "session.read",
  "plan.read",
  "comment.read",
  "memory.read",
  "activity.read",
  "snapshot.read",
] as const satisfies readonly WorkspaceAction[];

const OWNER_ONLY = [
  "workspace.update",
  "workspace.delete",
  "invite.create",
  "invite.revoke",
  "member.remove",
  "member.role.update",
  "memory.approve",
  "memory.archive",
] as const satisfies readonly WorkspaceAction[];

const EDITOR_ONLY = [
  "session.create",
  "session.update",
  "session.end",
  "plan.update",
  "snapshot.publish",
  "snapshot.review",
  "snapshot.apply",
] as const satisfies readonly WorkspaceAction[];

const EDITOR_AND_COMMENTER = [
  "comment.create",
  "memory.propose",
] as const satisfies readonly WorkspaceAction[];

const ALL_ACTIONS = [
  ...READS,
  ...OWNER_ONLY,
  ...EDITOR_ONLY,
  ...EDITOR_AND_COMMENTER,
] satisfies readonly WorkspaceAction[];

/** The matrix as the roadmap states it, written out independently of the implementation. */
const EXPECTED: Record<WorkspaceRole, readonly WorkspaceAction[]> = {
  owner: ALL_ACTIONS,
  editor: [...READS, ...EDITOR_ONLY, ...EDITOR_AND_COMMENTER],
  commenter: [...READS, ...EDITOR_AND_COMMENTER],
  viewer: READS,
};

const RESOURCE_KIND: Record<WorkspaceAction, AuthorizableResourceKind> = {
  "workspace.read": "workspace",
  "workspace.update": "workspace",
  "workspace.delete": "workspace",
  "invite.create": "invite",
  "invite.revoke": "invite",
  "member.read": "member",
  "member.remove": "member",
  "member.role.update": "member",
  "session.create": "session",
  "session.read": "session",
  "session.update": "session",
  "session.end": "session",
  "plan.read": "plan",
  "plan.update": "plan",
  "comment.create": "comment",
  "comment.read": "comment",
  "memory.read": "memory",
  "memory.propose": "memory",
  "memory.approve": "memory",
  "memory.archive": "memory",
  "activity.read": "activity",
  "snapshot.read": "snapshot",
  "snapshot.publish": "snapshot",
  "snapshot.review": "snapshot",
  "snapshot.apply": "snapshot",
};

const actorWith = (role: WorkspaceRole): AuthorizationActor => ({
  userId: USER_ID,
  role,
  workspaceId: WORKSPACE_ID,
});

const resourceFor = (action: WorkspaceAction): AuthorizationResource => ({
  kind: RESOURCE_KIND[action],
  workspaceId: WORKSPACE_ID,
});

for (const role of ROLES) {
  for (const action of ALL_ACTIONS) {
    const allowed = EXPECTED[role].includes(action);
    test(`${role} ${allowed ? "may" : "may not"} ${action}`, () => {
      assert.deepEqual(
        authorize(actorWith(role), action, resourceFor(action)),
        allowed ? { allowed: true } : { allowed: false, code: "insufficient_role" },
      );
    });
  }
}

test("the action table lists every action once", () => {
  assert.deepEqual([...ALL_ACTIONS].sort(), Object.keys(RESOURCE_KIND).sort());
  assert.equal(new Set(ALL_ACTIONS).size, ALL_ACTIONS.length);
});

test("the expected matrix names no action twice per role", () => {
  for (const role of ROLES) {
    assert.equal(new Set(EXPECTED[role]).size, EXPECTED[role].length);
  }
});

test("a removed member is denied every action under every role", () => {
  for (const role of ROLES) {
    for (const action of ALL_ACTIONS) {
      assert.deepEqual(
        authorize(
          { ...actorWith(role), removedAt: "2026-01-01T00:00:00.000Z" },
          action,
          resourceFor(action),
        ),
        { allowed: false, code: "removed" },
      );
    }
  }
});

test("removal outranks a cross-workspace resource and an unknown vocabulary", () => {
  assert.deepEqual(
    authorize(
      { ...actorWith("owner"), removedAt: "2026-01-01T00:00:00.000Z" },
      "workspace.explode" as WorkspaceAction,
      { kind: "galaxy" as AuthorizableResourceKind, workspaceId: OTHER_WORKSPACE_ID },
    ),
    { allowed: false, code: "removed" },
  );
});

test("a resource from another workspace is denied under every role and action", () => {
  for (const role of ROLES) {
    for (const action of ALL_ACTIONS) {
      assert.deepEqual(
        authorize(actorWith(role), action, {
          ...resourceFor(action),
          workspaceId: OTHER_WORKSPACE_ID,
        }),
        { allowed: false, code: "cross_workspace" },
      );
    }
  }
});

test("an action outside the vocabulary is denied even for the owner", () => {
  for (const action of ["workspace.explode", "toString", ""]) {
    assert.deepEqual(
      authorize(actorWith("owner"), action as WorkspaceAction, resourceFor("workspace.read")),
      { allowed: false, code: "unknown_action" },
    );
  }
});

test("a resource kind outside the vocabulary is denied even for the owner", () => {
  for (const kind of ["galaxy", "toString", ""]) {
    assert.deepEqual(
      authorize(actorWith("owner"), "workspace.read", {
        kind: kind as AuthorizableResourceKind,
        workspaceId: WORKSPACE_ID,
      }),
      { allowed: false, code: "unknown_resource" },
    );
  }
});

test("an unrecognised role is denied rather than treated as viewer", () => {
  assert.deepEqual(
    authorize(actorWith("admin" as WorkspaceRole), "workspace.read", resourceFor("workspace.read")),
    { allowed: false, code: "insufficient_role" },
  );
});
