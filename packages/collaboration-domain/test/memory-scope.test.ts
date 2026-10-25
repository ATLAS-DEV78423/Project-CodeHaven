import assert from "node:assert/strict";
import test from "node:test";
import type { MemoryScope, UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import type { AuthorizationActor } from "../src/identity/authorize.ts";
import { authorizeMemoryScope, type MemoryScopeOperation } from "../src/identity/memory-scope.ts";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111" as WorkspaceId;
const USER_ID = "22222222-2222-4222-8222-222222222222" as UserId;
const OTHER_USER_ID = "33333333-3333-4333-8333-333333333333" as UserId;

const ROLES = [
  "owner",
  "editor",
  "commenter",
  "viewer",
] as const satisfies readonly WorkspaceRole[];
const OPERATIONS = ["read", "write"] as const satisfies readonly MemoryScopeOperation[];

const actorWith = (role: WorkspaceRole): AuthorizationActor => ({
  userId: USER_ID,
  role,
  workspaceId: WORKSPACE_ID,
});

/** The shared-scope rules as the roadmap states them, written independently of the implementation. */
const SHARED_EXPECTED: Record<
  "session_shared" | "workspace_shared",
  Record<MemoryScopeOperation, readonly WorkspaceRole[]>
> = {
  session_shared: {
    read: ROLES,
    write: ["owner", "editor", "commenter"],
  },
  workspace_shared: {
    read: ROLES,
    write: ["owner", "editor"],
  },
};

const PRIVATE_SCOPES = ["user_private", "portable_user"] as const;
const OWNED_SCOPES = ["agent_private", "user_private", "portable_user"] as const;

for (const scope of ["session_shared", "workspace_shared"] as const) {
  for (const operation of OPERATIONS) {
    for (const role of ROLES) {
      const allowed = SHARED_EXPECTED[scope][operation].includes(role);
      test(`${scope} ${operation} as ${role} is ${allowed ? "allowed" : "denied"}`, () => {
        assert.deepEqual(
          authorizeMemoryScope(actorWith(role), scope, operation),
          allowed ? { allowed: true } : { allowed: false, code: "insufficient_role" },
        );
      });
    }
  }
}

for (const scope of PRIVATE_SCOPES) {
  for (const operation of OPERATIONS) {
    for (const role of ROLES) {
      test(`${scope} ${operation} as ${role}: the owning user may, another user may not`, () => {
        assert.deepEqual(authorizeMemoryScope(actorWith(role), scope, operation, USER_ID), {
          allowed: true,
        });
        assert.deepEqual(authorizeMemoryScope(actorWith(role), scope, operation, OTHER_USER_ID), {
          allowed: false,
          code: "not_owner",
        });
      });
    }
  }
}

for (const operation of OPERATIONS) {
  for (const role of ROLES) {
    test(`agent_private ${operation} as ${role}: the lane owner may, another user may not`, () => {
      assert.deepEqual(authorizeMemoryScope(actorWith(role), "agent_private", operation, USER_ID), {
        allowed: true,
      });
      assert.deepEqual(
        authorizeMemoryScope(actorWith(role), "agent_private", operation, OTHER_USER_ID),
        { allowed: false, code: "not_owner" },
      );
    });
  }
}

test("a scope outside the vocabulary is denied", () => {
  for (const operation of OPERATIONS) {
    assert.deepEqual(
      authorizeMemoryScope(actorWith("owner"), "galaxy_shared" as MemoryScope, operation, USER_ID),
      { allowed: false, code: "unknown_scope" },
    );
  }
});

test("a private scope with no owner supplied is denied", () => {
  for (const scope of OWNED_SCOPES) {
    for (const operation of OPERATIONS) {
      assert.deepEqual(authorizeMemoryScope(actorWith("owner"), scope, operation), {
        allowed: false,
        code: "not_owner",
      });
    }
  }
});

test("a removed member is denied every scope, including memories they own", () => {
  const removed = { ...actorWith("owner"), removedAt: "2026-01-01T00:00:00.000Z" };
  assert.deepEqual(authorizeMemoryScope(removed, "session_shared", "read"), {
    allowed: false,
    code: "removed",
  });
  assert.deepEqual(authorizeMemoryScope(removed, "workspace_shared", "write"), {
    allowed: false,
    code: "removed",
  });
  assert.deepEqual(authorizeMemoryScope(removed, "user_private", "read", USER_ID), {
    allowed: false,
    code: "removed",
  });
  assert.deepEqual(authorizeMemoryScope(removed, "agent_private", "write", USER_ID), {
    allowed: false,
    code: "removed",
  });
});

test("an unrecognised role is denied on shared scopes", () => {
  for (const scope of ["session_shared", "workspace_shared"] as const) {
    for (const operation of OPERATIONS) {
      assert.deepEqual(
        authorizeMemoryScope(actorWith("admin" as WorkspaceRole), scope, operation),
        { allowed: false, code: "insufficient_role" },
      );
    }
  }
});
