/**
 * A manifest anchor names evidence; it never carries it.
 *
 * The commit id, test result, and session id are deliberately dropped: the
 * summary is the anchor kind plus the path or symbol it points at.
 */
const toManifestAnchor = (anchor) => ({
    kind: anchor.kind,
    ...("path" in anchor ? { path: anchor.path } : {}),
    ...("symbol" in anchor ? { symbol: anchor.symbol } : {}),
    ...("contentHash" in anchor ? { contentHash: anchor.contentHash } : {}),
});
export const manifestAnchors = (anchors) => anchors.map(toManifestAnchor);
// ponytail: character count stands in for bytes; switch to Buffer.byteLength if
// multibyte statements ever press against the prompt budget.
export const approxMemoryBytes = (statement, anchors) => statement.length + JSON.stringify(anchors).length;
/**
 * The first source reference is the provenance a manifest shows.
 *
 * A settled memory always has one; the fallback keeps the function total for
 * callers that hand it an item the contract would reject.
 */
export const sourceKindOf = (item) => item.sourceRefs[0]?.kind ?? "agent_proposal";
export const buildMemoryManifest = (entries) => entries.map(({ item, reason }) => {
    const anchors = manifestAnchors(item.anchors);
    return {
        memoryId: item.id,
        scope: item.scope,
        kind: item.kind,
        status: item.status,
        confidence: item.confidence,
        statement: item.statement,
        reason,
        sourceKind: sourceKindOf(item),
        anchors,
        approxBytes: approxMemoryBytes(item.statement, anchors),
    };
});
export const buildContextManifest = (options) => ({
    // The contracts schema caps entries at 500.
    entries: options.localIndexHits.slice(0, 500).map((hit) => ({
        path: hit.path,
        startLine: hit.startLine,
        endLine: hit.endLine,
        contentHash: hit.contentHash,
        category: "index_hit",
        reason: "local_index_hit",
        memoryIds: [...(options.memoryIdsByPath.get(hit.path) ?? [])].slice(0, 50),
    })),
    approxBytes: options.localIndexHits.reduce((total, hit) => total + hit.excerpt.length, 0),
});
//# sourceMappingURL=manifest.js.map