import type { MemoryClaim, MemoryItem } from "@codehaven/contracts";
import type { MemoryEntity } from "./graph-projector.ts";
import type { MemorySnapshot } from "./replay.ts";
export interface MemoryExport {
    schemaVersion: 1;
    exportedAt: string;
    workspaceId?: string;
    items: readonly MemoryItem[];
    claims: readonly MemoryClaim[];
    entities: readonly MemoryEntity[];
    excluded: readonly {
        memoryId: string;
        reason: string;
    }[];
}
export declare const exportApprovedMemory: (snapshot: MemorySnapshot, options?: {
    now?: () => string;
    workspaceId?: string;
}) => MemoryExport;
//# sourceMappingURL=export.d.ts.map