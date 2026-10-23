import type { MemoryActorRef, MemoryItem, MemoryScope, UserId } from "@codehaven/contracts";

export interface MemoryPolicy {
  canRead(actor: MemoryActorRef, item: MemoryItem): boolean;
  canPropose(actor: MemoryActorRef, scope: MemoryScope): boolean;
  canApprove(actor: MemoryActorRef, item: MemoryItem): boolean;
  canArchive(actor: MemoryActorRef, item: MemoryItem): boolean;
}

const canSettle = (actor: MemoryActorRef): boolean =>
  actor.kind === "user" || actor.kind === "system";

export const createDefaultMemoryPolicy = (options?: { ownerUserId?: UserId }): MemoryPolicy => {
  const ownerUserId = options?.ownerUserId;

  const canRead = (actor: MemoryActorRef, item: MemoryItem): boolean => {
    switch (item.scope) {
      case "workspace_shared":
      case "session_shared":
        return true;
      case "user_private":
      case "portable_user": {
        const itemOwner = item.author.ownerUserId;
        if (itemOwner === undefined) return false;
        if (ownerUserId !== undefined && ownerUserId !== itemOwner) return false;
        return actor.ownerUserId === itemOwner;
      }
      case "agent_private": {
        const itemLane = item.author.laneId;
        if (itemLane === undefined) return false;
        if (actor.kind !== "agent" && actor.kind !== "agent_instance") return false;
        return actor.laneId === itemLane;
      }
    }
  };

  return {
    canRead,
    canPropose: (_actor: MemoryActorRef, _scope: MemoryScope): boolean => true,
    canApprove: (actor: MemoryActorRef, _item: MemoryItem): boolean => canSettle(actor),
    canArchive: (actor: MemoryActorRef, _item: MemoryItem): boolean => canSettle(actor),
  };
};
