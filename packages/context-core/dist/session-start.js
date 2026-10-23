// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so the prompt hash can use node:crypto.
/// <reference types="node" />
import { createHash } from "node:crypto";
import { applyPreviewRemovals, buildContextPreview } from "./context-preview.js";
import { buildContextManifest, buildMemoryManifest } from "./manifest.js";
import { MEMORY_PROMPT_VERSION, renderMemoryPrompt, selectMemoryForContext, } from "./memory-context.js";
const sha256 = (value) => createHash("sha256").update(value, "utf8").digest("hex");
const memoryIdsByPathOf = (entries) => {
    const byPath = new Map();
    for (const entry of entries) {
        for (const anchor of entry.anchors) {
            if (anchor.path === undefined)
                continue;
            const ids = byPath.get(anchor.path);
            if (ids === undefined) {
                byPath.set(anchor.path, new Set([entry.memoryId]));
            }
            else {
                ids.add(entry.memoryId);
            }
        }
    }
    return new Map([...byPath].map(([path, ids]) => [path, [...ids]]));
};
/**
 * The agent-start package: what a fresh agent is told, and the hash of it.
 *
 * The rendered prompt is returned to the caller and hashed locally; this
 * package never logs it. Removals are applied to the preview first, so a
 * removed memory reaches neither the manifest nor the prompt.
 */
export const buildAgentStartMemoryPackage = (options) => {
    // ponytail: selection runs once here and once inside buildContextPreview; fold
    // the two if a workspace ever carries thousands of memory items.
    const { included } = selectMemoryForContext(options);
    const preview = applyPreviewRemovals(buildContextPreview(options), options.removedMemoryIds ?? []);
    const keptIds = new Set(preview.entries.filter((entry) => !entry.removed).map((entry) => entry.memoryId));
    const kept = included.filter((entry) => keptIds.has(entry.item.id));
    const approvedMemory = buildMemoryManifest(kept);
    const renderedInstructions = renderMemoryPrompt({
        instructions: kept,
        manifest: approvedMemory,
        ...(options.sessionGoal === undefined ? {} : { sessionGoal: options.sessionGoal }),
        ...(options.planSummary === undefined ? {} : { planSummary: options.planSummary }),
        ...(options.recoveryInstructions === undefined
            ? {}
            : { recoveryInstructions: options.recoveryInstructions }),
    });
    return {
        promptVersion: MEMORY_PROMPT_VERSION,
        renderedInstructions,
        approvedMemory,
        contextManifest: buildContextManifest({
            localIndexHits: options.localIndexHits,
            memoryIdsByPath: memoryIdsByPathOf(approvedMemory),
        }),
        promptHash: sha256(renderedInstructions),
        excluded: preview.excluded,
    };
};
//# sourceMappingURL=session-start.js.map