import type { MemoryActorRef, MemoryItem, MemoryScope } from "./memory.ts";

/**
 * Who may read, propose, approve or archive a memory in a given scope.
 *
 * A domain seam rather than a wire shape, and it lives in this package for one
 * reason: it is the only package both sides of the seam already depend on.
 * `memory-core` consults it (`selectMemoryForContext`) and `collaboration-domain`
 * owns the role/action rule that answers it (`authorizeMemoryScope`). Putting
 * the interface in either one would force a package edge in the wrong direction
 * — a coordination engine that imports the memory projection, or a prompt
 * assembler that imports the role matrix. In the leaf, both stay at `contracts`.
 *
 * Every method must fail closed. An actor the policy cannot describe is denied,
 * never allowed by omission: the difference between "this policy has no opinion"
 * and "this policy permits it" is the difference between a gate and a comment.
 */
export type MemoryPolicy = {
  /** May this actor see this item at all? */
  readonly canRead: (actor: MemoryActorRef, item: MemoryItem) => boolean;
  /** May this actor propose a new memory into this scope? */
  readonly canPropose: (actor: MemoryActorRef, scope: MemoryScope) => boolean;
  /** May this actor settle a proposal — approve it as shared truth? */
  readonly canApprove: (actor: MemoryActorRef, item: MemoryItem) => boolean;
  /** May this actor retire an item without deleting its history? */
  readonly canArchive: (actor: MemoryActorRef, item: MemoryItem) => boolean;
};
