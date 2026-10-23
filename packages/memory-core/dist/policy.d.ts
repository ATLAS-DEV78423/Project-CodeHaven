import type { MemoryActorRef, MemoryItem, MemoryScope, UserId } from "@codehaven/contracts";
export interface MemoryPolicy {
    canRead(actor: MemoryActorRef, item: MemoryItem): boolean;
    canPropose(actor: MemoryActorRef, scope: MemoryScope): boolean;
    canApprove(actor: MemoryActorRef, item: MemoryItem): boolean;
    canArchive(actor: MemoryActorRef, item: MemoryItem): boolean;
}
export declare const createDefaultMemoryPolicy: (options?: {
    ownerUserId?: UserId;
}) => MemoryPolicy;
//# sourceMappingURL=policy.d.ts.map