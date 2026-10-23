import { deriveEntityId } from "./ids.js";
const EXPORTED_STATUSES = new Set(["approved", "refreshed"]);
const compare = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const isExported = (item) => EXPORTED_STATUSES.has(item.status);
/** The entities one claim mentions: its subject, and its object as a ref or a bare code. */
const entityIdsOf = (claim) => [
    deriveEntityId(claim.subject),
    // A bare object is projected as a resource entity; this mirrors graph-projector.
    typeof claim.object === "string"
        ? deriveEntityId({ kind: "resource", name: claim.object })
        : deriveEntityId(claim.object),
];
export const exportApprovedMemory = (snapshot, options) => {
    const exportedAt = (options?.now ?? (() => new Date().toISOString()))();
    const items = snapshot.items.filter(isExported).sort((left, right) => compare(left.id, right.id));
    const exportedIds = new Set(items.map((item) => item.id));
    const claims = snapshot.claims
        .filter((claim) => exportedIds.has(claim.memoryId))
        .sort((left, right) => compare(left.id, right.id));
    const mentioned = new Set(claims.flatMap(entityIdsOf));
    const entities = snapshot.entities
        .filter((entity) => mentioned.has(entity.id))
        .sort((left, right) => compare(left.id, right.id));
    const excluded = snapshot.items
        .filter((item) => !isExported(item))
        .map((item) => ({ memoryId: item.id, reason: item.status }))
        .sort((left, right) => compare(left.memoryId, right.memoryId));
    return {
        schemaVersion: 1,
        exportedAt,
        // A snapshot is always one workspace's replay, so the id is a label, not a filter.
        ...(options?.workspaceId === undefined ? {} : { workspaceId: options.workspaceId }),
        items,
        claims,
        entities,
        excluded,
    };
};
//# sourceMappingURL=export.js.map