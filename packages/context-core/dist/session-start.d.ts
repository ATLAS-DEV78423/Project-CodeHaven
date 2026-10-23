import type { ContextManifest, ExcludedContextEntry, MemoryManifestEntry } from "@codehaven/contracts";
import { MEMORY_PROMPT_VERSION, type MemoryContextOptions } from "./memory-context.ts";
export type AgentStartMemoryPackage = {
    promptVersion: typeof MEMORY_PROMPT_VERSION;
    renderedInstructions: string;
    approvedMemory: readonly MemoryManifestEntry[];
    contextManifest: ContextManifest;
    promptHash: string;
    excluded: readonly ExcludedContextEntry[];
};
/**
 * The agent-start package: what a fresh agent is told, and the hash of it.
 *
 * The rendered prompt is returned to the caller and hashed locally; this
 * package never logs it. Removals are applied to the preview first, so a
 * removed memory reaches neither the manifest nor the prompt.
 */
export declare const buildAgentStartMemoryPackage: (options: MemoryContextOptions & {
    removedMemoryIds?: readonly string[];
}) => AgentStartMemoryPackage;
//# sourceMappingURL=session-start.d.ts.map