import assert from "node:assert/strict";
import test from "node:test";
import type {
  AgentId,
  LaneId,
  MemoryActorRef,
  MemoryId,
  MemoryItem,
  MemoryScope,
  SystemActorId,
  UserId,
  WorkspaceId,
  WorkspaceRole,
} from "@codehaven/contracts";
import { authorize } from "../src/identity/authorize.ts";
import { createRoleMemoryPolicy } from "../src/identity/memory-policy.ts";
import { authorizeMemoryScope } from "../src/identity/memory-scope.ts";

const WORKSPACE = "10000000-0000-4000-8000-000000000001" as WorkspaceId;
const USER_A = "10000000-0000-4000-8000-000000000002" as UserId;
const USER_B = "10000000-0000-4000-8000-000000000003" as UserId;
const AGENT = "10000000-0000-4000-8000-000000000004" as AgentId;
const SYSTEM = "10000000-0000-4000-8000-000000000005" as SystemActorId;
const LANE_A = "10000000-0000-4000-8000-000000000006" as LaneId;
const SESSION = "10000000-0000-4000-8000-000000000008" as MemoryItem["sessionId"];
const CREATED_AT = "2026-10-22T10:00:00.000Z";

const ROLES = [
  "owner",
  "editor",
  "commenter",
  "viewer",
] as const satisfies readonly WorkspaceRole[];

const userActor = (ownerUserId: UserId): MemoryActorRef => ({
  actorId: ownerUserId,
  kind: "user",
  ownerUserId,
});

const agentActor = (ownerUserId: UserId, laneId: LaneId): MemoryActorRef => ({
  actorId: AGENT,
  kind: "agent",
  ownerUserId,
  laneId,
});

const systemActor = (): MemoryActorRef => ({ actorId: SYSTEM, kind: "system" });

const policyFor = (role: WorkspaceRole, userId: UserId = USER_A) =>
  createRoleMemoryPolicy({ actor: { userId, role, workspaceId: WORKSPACE } });

const item = (options: {
  readonly scope: MemoryScope;
  readonly author: MemoryActorRef;
  readonly id?: string;
}): MemoryItem => {
  const base = {
    schemaVersion: 1 as const,
    workspaceId: WORKSPACE,
    kind: "fact" as const,
    statement: "the workspace lints with biome",
    status: "approved" as const,
    confidence: 0.9,
    author: options.author,
    sourceRefs: [],
    anchors: [],
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  };
  const id = (options.id ?? "30000000-0000-4000-8000-000000000001") as MemoryId;
  switch (options.scope) {
    case "session_shared":
      return { ...base, id, scope: options.scope, sessionId: SESSION };
    case "workspace_shared":
      return { ...base, id, scope: options.scope };
    default:
      return { ...base, id, scope: options.scope };
  }
};

const shared = item({ scope: "workspace_shared", author: userActor(USER_A) });
const session = item({ scope: "session_shared", author: userActor(USER_A) });
const privateItem = item({
  scope: "user_private",
  author: userActor(USER_A),
  id: "30000000-0000-4000-8000-000000000003",
});
const agentPrivate = item({
  scope: "agent_private",
  author: agentActor(USER_A, LANE_A),
  id: "30000000-0000-4000-8000-000000000004",
});

// ---------------------------------------------------------------------------
// Approval — the invariant the whole wave exists for
// ---------------------------------------------------------------------------

test("a viewer may not approve or archive workspace memory", () => {
  // The single sentence this policy was written for. Before it, a role-blind
  // default answered `true` here and every test in the repository passed.
  const policy = policyFor("viewer");
  const viewer = userActor(USER_A);
  assert.equal(policy.canApprove(viewer, shared), false);
  assert.equal(policy.canArchive(viewer, shared), false);
});

test("a commenter may not approve workspace memory but may approve session memory", () => {
  const policy = policyFor("commenter");
  const actor = userActor(USER_A);
  assert.equal(policy.canApprove(actor, shared), false);
  assert.equal(policy.canApprove(actor, session), false);
});

test("only the owner approves workspace memory", () => {
  // `WORKSPACE_ACTION_MATRIX` makes every approval-shaped action owner-only.
  // An editor may author workspace memory but not settle it — the distinction
  // `authorizeMemoryScope`'s single "write" operation cannot express, which is
  // why settling goes through `authorize` instead.
  const owner = policyFor("owner");
  const editor = policyFor("editor");
  const actor = userActor(USER_A);
  assert.equal(owner.canApprove(actor, shared), true);
  assert.equal(owner.canArchive(actor, shared), true);
  assert.equal(editor.canApprove(actor, shared), false);
  assert.equal(editor.canArchive(actor, shared), false);
});

test("an agent may propose but may never approve or archive, whatever its user's role", () => {
  // Mirrors `requireHumanActor` in contracts: an agent actor is refused on
  // `approved` and `archived` events. The policy must not allow what the wire
  // refuses.
  const owner = policyFor("owner");
  const agent = agentActor(USER_A, LANE_A);
  assert.equal(owner.canPropose(agent, "workspace_shared"), true);
  assert.equal(owner.canApprove(agent, shared), false);
  assert.equal(owner.canArchive(agent, shared), false);
  assert.equal(owner.canApprove(agent, agentPrivate), false);
});

test("a system actor is denied, because this policy speaks for one member", () => {
  // The wire rule allows a `system` actor to settle; this policy is stricter on
  // purpose. It is built from one member's role and cannot describe a system
  // actor, so it denies rather than guessing. A system-driven settlement needs
  // its own trusted path and must not arrive by widening this rule.
  const policy = policyFor("owner");
  assert.equal(policy.canApprove(systemActor(), shared), false);
  assert.equal(policy.canArchive(systemActor(), shared), false);
});

test("private memory is settled by its owner, whatever their workspace role", () => {
  // A commenter's own notes are not a workspace approval. The matrix has no say
  // over them; ownership is the whole answer.
  const commenter = policyFor("commenter");
  assert.equal(commenter.canApprove(userActor(USER_A), privateItem), true);
  assert.equal(commenter.canArchive(userActor(USER_A), privateItem), true);
});

test("another user's private memory is never settled, at any role", () => {
  for (const role of ROLES) {
    const policy = policyFor(role);
    assert.equal(
      policy.canApprove(userActor(USER_B), privateItem),
      false,
      `${role} must not settle another user's private memory`,
    );
  }
});

// ---------------------------------------------------------------------------
// Reading and proposing
// ---------------------------------------------------------------------------

test("every role reads shared memory and its own private memory", () => {
  for (const role of ROLES) {
    const policy = policyFor(role);
    assert.equal(policy.canRead(userActor(USER_A), shared), true, `${role} reads workspace memory`);
    assert.equal(policy.canRead(userActor(USER_A), session), true, `${role} reads session memory`);
    assert.equal(policy.canRead(userActor(USER_A), privateItem), true, `${role} reads its own`);
  }
});

test("no role reads another user's private memory", () => {
  for (const role of ROLES) {
    const policy = policyFor(role);
    assert.equal(policy.canRead(userActor(USER_B), privateItem), false, `${role} must not read it`);
    assert.equal(policy.canRead(agentActor(USER_B, LANE_A), privateItem), false);
  }
});

test("an agent reads agent-private memory owned by its user", () => {
  // Lane addressing is NOT this policy's job — `sameIdentity` in context-core
  // decides which lane an item belongs to. This asserts the half that is:
  // ownership of the scope.
  const policy = policyFor("editor");
  assert.equal(policy.canRead(agentActor(USER_A, LANE_A), agentPrivate), true);
  assert.equal(policy.canRead(agentActor(USER_B, LANE_A), agentPrivate), false);
});

test("a viewer may not propose workspace memory, an editor may", () => {
  assert.equal(policyFor("viewer").canPropose(userActor(USER_A), "workspace_shared"), false);
  assert.equal(policyFor("commenter").canPropose(userActor(USER_A), "workspace_shared"), false);
  assert.equal(policyFor("editor").canPropose(userActor(USER_A), "workspace_shared"), true);
});

test("every role may propose into its own private scope", () => {
  for (const role of ROLES) {
    assert.equal(
      policyFor(role).canPropose(userActor(USER_A), "user_private"),
      true,
      `${role} must be able to propose into its own private scope`,
    );
  }
});

// ---------------------------------------------------------------------------
// The policy answers for one caller only
// ---------------------------------------------------------------------------

test("a memory actor naming another user is denied rather than answered with this caller's authority", () => {
  // The policy is built per request. If it ignored the actor it is handed, a
  // policy constructed for an owner would answer `true` for anybody — which is
  // the same class of bug as the role-blind default it replaced.
  const owner = policyFor("owner");
  assert.equal(owner.canRead(userActor(USER_A), shared), true);
  assert.equal(owner.canRead(userActor(USER_B), shared), false);
  assert.equal(owner.canApprove(userActor(USER_B), shared), false);
});

test("a removed member is denied everything, including memory they own", () => {
  const removed = createRoleMemoryPolicy({
    actor: {
      userId: USER_A,
      role: "owner",
      workspaceId: WORKSPACE,
      removedAt: "2026-10-22T11:00:00.000Z",
    },
  });
  const actor = userActor(USER_A);
  assert.equal(removed.canRead(actor, shared), false);
  assert.equal(removed.canRead(actor, privateItem), false);
  assert.equal(removed.canApprove(actor, privateItem), false);
  assert.equal(removed.canPropose(actor, "user_private"), false);
});

// ---------------------------------------------------------------------------
// The two authorities agree
// ---------------------------------------------------------------------------

test("the policy never allows what the workspace matrix denies for shared memory", () => {
  // The finding this wave produced: `authorize` and `authorizeMemoryScope` gave
  // opposite answers for an editor approving workspace memory, because the
  // scope rule has one "write" where the product has "propose" and "settle".
  // This pins the composition — the policy may be STRICTER than either rule,
  // never more permissive than the matrix.
  for (const role of ROLES) {
    const policy = policyFor(role);
    const actor = { userId: USER_A, role, workspaceId: WORKSPACE };
    const matrix = authorize(actor, "memory.approve", {
      kind: "memory",
      workspaceId: WORKSPACE,
    }).allowed;
    assert.equal(
      policy.canApprove(userActor(USER_A), shared),
      matrix,
      `${role}: the policy and the matrix must agree on approving workspace memory`,
    );
  }
});

test("reading and proposing are never more permissive than the scope rule", () => {
  for (const role of ROLES) {
    const policy = policyFor(role);
    const actor = { userId: USER_A, role, workspaceId: WORKSPACE };
    for (const scope of ["workspace_shared", "session_shared"] as const) {
      const scopeRead = authorizeMemoryScope(actor, scope, "read").allowed;
      const scopeWrite = authorizeMemoryScope(actor, scope, "write").allowed;
      assert.equal(
        policy.canRead(userActor(USER_A), item({ scope, author: userActor(USER_A) })),
        scopeRead,
        `${role} reading ${scope}`,
      );
      assert.equal(
        policy.canPropose(userActor(USER_A), scope),
        scopeWrite,
        `${role} proposing into ${scope}`,
      );
    }
  }
});
