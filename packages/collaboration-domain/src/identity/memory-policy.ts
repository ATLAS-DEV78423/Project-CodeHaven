import type {
  MemoryActorRef,
  MemoryItem,
  MemoryPolicy,
  MemoryScope,
  UserId,
} from "@codehaven/contracts";
import { type AuthorizationActor, authorize } from "./authorize.ts";
import { authorizeMemoryScope } from "./memory-scope.ts";

/**
 * The one production answer to "who may read, propose, approve or archive a
 * memory in this scope".
 *
 * Before this existed the rule was written twice: `authorizeMemoryScope`
 * (correct, and with no production caller) and `createDefaultMemoryPolicy` in
 * `memory-core` (role-blind, and the one actually reached as a fallback). A
 * viewer approving workspace memory passed every test in the repository.
 *
 * ## Two rules disagreed, and the stricter one wins
 *
 * Writing this surfaced a conflict that had never been executable, because
 * nothing called either rule on an approval path:
 *
 *   authorize(editor, "memory.approve", memory)            -> denied
 *   authorizeMemoryScope(editor, "workspace_shared", "write") -> allowed
 *
 * `WORKSPACE_ACTION_MATRIX` makes every approval-shaped action owner-only, and
 * `authorize()` is the repo's declared single decision point for role × action
 * × resource. `authorizeMemoryScope` has only `read` and `write`, so its
 * "write" covers BOTH proposing content and settling it — two acts the matrix
 * keeps apart (`memory.propose` is not-viewer, `memory.approve` is owner).
 *
 * Resolution, and why it is not a coin toss: settling a shared memory is an
 * approval, so it goes through the matrix. Proposing is authoring content, so
 * it goes through the scope rule — which is stricter than the matrix there
 * anyway (editor for workspace memory, commenter for session memory, against
 * the matrix's not-viewer), so no caller gains access by the split. A rule
 * that widens what a role may do is not a rule this file is entitled to invent.
 *
 * Private scopes are the exception, and they need to be: a commenter's own
 * `user_private` memory is not a workspace approval at all. The workspace role
 * matrix has nothing to say about it, and ownership is the whole answer.
 *
 * `packages/collaboration-domain/test/memory-policy.test.ts` pins the agreement
 * between the two rules rather than restating either.
 *
 * ## The policy answers for one caller
 *
 * It is built per request from the authenticated actor, and the methods still
 * receive a `MemoryActorRef` — so a reference naming a different user is denied
 * rather than answered with this caller's authority.
 *
 * ## What this policy is not
 *
 * It answers the AUTHORIZATION half: does this member's role reach this scope.
 * The ADDRESSING half — is this item even in the caller's workspace, session or
 * lane — belongs to whoever holds the item list, and `selectMemoryForContext`
 * applies it as `sameIdentity` before consulting the policy. Both gates must
 * pass. Conflating them would put lane routing inside a role rule that has no
 * lane in it.
 */
export const createRoleMemoryPolicy = (options: {
  /** The authenticated caller: identity, workspace role, and removal state. */
  readonly actor: AuthorizationActor;
}): MemoryPolicy => {
  const { actor } = options;

  /**
   * The caller as the scope rule sees them, or `undefined` when the memory
   * actor is somebody else.
   *
   * `MemoryActorRef` always names its owning user for user and agent actors
   * (the contract refuses one that does not), and an agent acts as its owning
   * user — so the comparison is a user comparison, never a role comparison.
   */
  const callerOf = (ref: MemoryActorRef): AuthorizationActor | undefined =>
    ref.ownerUserId === actor.userId ? actor : undefined;

  /**
   * Who owns the scope this item lives in, or `undefined` for a shared scope.
   *
   * The three private scopes are owned by the user the memory belongs to: the
   * lane's owner for `agent_private`, the memory's user for `user_private` and
   * `portable_user`.
   */
  const ownerOf = (item: MemoryItem): UserId | undefined => {
    switch (item.scope) {
      case "agent_private":
      case "user_private":
      case "portable_user":
        return item.author.ownerUserId;
      case "workspace_shared":
      case "session_shared":
        return undefined;
    }
  };

  const isPrivate = (scope: MemoryScope): boolean =>
    scope === "agent_private" || scope === "user_private" || scope === "portable_user";

  const decideScope = (
    caller: AuthorizationActor,
    scope: MemoryScope,
    operation: "read" | "write",
    ownerUserId: UserId | undefined,
  ): boolean => authorizeMemoryScope(caller, scope, operation, ownerUserId).allowed;

  /**
   * Only a human may settle a memory, through this policy.
   *
   * `requireHumanActor` in `packages/contracts/src/memory-events.ts` allows a
   * `user` or a `system` actor. This is deliberately STRICTER: the policy is
   * built from one workspace member's role, so it has no way to describe a
   * system actor — and an actor the policy cannot describe is denied, never
   * allowed by omission. A system-driven settlement (a scheduled refresh, a
   * migration) therefore needs its own trusted server-side path, which does not
   * exist yet; it must not arrive by widening this rule.
   *
   * Agents are refused outright: an agent may propose, but the decision that
   * changes a shared memory's status carries a human. The wire rule refuses an
   * agent actor on `approved`, `rejected`, `superseded`, `stale_confirmed`,
   * `archived` and `conflict_resolved` for the same reason.
   */
  const maySettle = (ref: MemoryActorRef): boolean => ref.kind === "user";

  /**
   * May this caller settle (approve, archive) this item?
   *
   * Private memory: ownership, and nothing else — a workspace role has no say
   * over your own notes. Shared memory: the workspace action matrix, because
   * settling is an approval and approvals are the matrix's business. The matrix
   * action is a parameter so `memory.archive` is decided by `memory.archive`,
   * not by its neighbour — they happen to share a role list today, and an edit
   * that separated them should not silently keep using the wrong one.
   */
  const settle =
    (action: "memory.approve" | "memory.archive") =>
    (ref: MemoryActorRef, item: MemoryItem): boolean => {
      if (!maySettle(ref)) {
        return false;
      }
      const caller = callerOf(ref);
      if (caller === undefined) {
        return false;
      }
      if (isPrivate(item.scope)) {
        return decideScope(caller, item.scope, "write", ownerOf(item));
      }
      return authorize(caller, action, { kind: "memory", workspaceId: caller.workspaceId })
        .allowed;
    };

  return {
    canRead: (ref, item) => {
      const caller = callerOf(ref);
      return caller !== undefined && decideScope(caller, item.scope, "read", ownerOf(item));
    },

    // A proposal has no item yet, so it has no author to compare against. The
    // proposing user IS the owner of whatever private scope they propose into,
    // which is what makes "you may propose into your own private scope, and
    // nobody else's" fall out of the same rule rather than a special case.
    canPropose: (ref, scope) => {
      const caller = callerOf(ref);
      return caller !== undefined && decideScope(caller, scope, "write", actor.userId);
    },

    // Archiving is the same authority as approving: both change what every
    // agent in the workspace will be given next, and the matrix treats
    // `memory.archive` exactly like `memory.approve`.
    canApprove: settle("memory.approve"),
    canArchive: settle("memory.archive"),
  };
};
