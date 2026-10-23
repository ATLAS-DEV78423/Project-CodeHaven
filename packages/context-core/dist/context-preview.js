import { approxMemoryBytes, manifestAnchors, sourceKindOf, } from "./manifest.js";
import { MEMORY_PROMPT_VERSION, selectMemoryForContext, } from "./memory-context.js";
const toPreviewEntry = (entry) => {
    const anchors = manifestAnchors(entry.item.anchors);
    return {
        memoryId: entry.item.id,
        scope: entry.item.scope,
        kind: entry.item.kind,
        status: entry.item.status,
        confidence: entry.item.confidence,
        statement: entry.item.statement,
        reason: entry.reason,
        anchors,
        sourceKind: sourceKindOf(entry.item),
        approxBytes: approxMemoryBytes(entry.item.statement, anchors),
        removed: false,
    };
};
export const buildContextPreview = (options) => {
    const { included, excluded } = selectMemoryForContext(options);
    const entries = included.map(toPreviewEntry);
    return {
        promptVersion: MEMORY_PROMPT_VERSION,
        entries,
        excluded,
        approxBytes: entries.reduce((total, entry) => total + entry.approxBytes, 0),
    };
};
export const applyPreviewRemovals = (preview, removedMemoryIds) => {
    const removed = new Set(removedMemoryIds);
    const entries = preview.entries.map((entry) => removed.has(entry.memoryId) ? { ...entry, removed: true } : entry);
    return {
        ...preview,
        entries,
        approxBytes: entries.reduce((total, entry) => total + (entry.removed ? 0 : entry.approxBytes), 0),
    };
};
//# sourceMappingURL=context-preview.js.map