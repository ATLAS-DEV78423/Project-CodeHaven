import { claimTuple, claimTupleKey } from "./claims.js";
import { deriveEdgeId, deriveEntityId } from "./ids.js";
const BARE_OBJECT_KIND = "resource";
const compare = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const smallestKind = (left, right) => compare(left, right) <= 0 ? left : right;
const isSettled = (item) => item !== undefined && (item.status === "approved" || item.status === "refreshed");
export const projectGraph = (claims, items) => {
    const itemById = new Map(items.map((item) => [item.id, item]));
    const entities = new Map();
    const groups = new Map();
    const addEntity = (kind, name) => {
        const id = deriveEntityId({ kind, name });
        if (entities.has(id))
            return;
        entities.set(id, { id, kind, name });
    };
    for (const claim of claims) {
        const tuple = claimTuple(claim);
        const key = claimTupleKey(tuple);
        const toKind = typeof claim.object === "string" ? BARE_OBJECT_KIND : claim.object.kind;
        addEntity(claim.subject.kind, claim.subject.name);
        addEntity(toKind, tuple.object);
        const group = groups.get(key);
        if (group) {
            group.fromKind = smallestKind(group.fromKind, claim.subject.kind);
            group.toKind = smallestKind(group.toKind, toKind);
            group.claims.push(claim);
            continue;
        }
        groups.set(key, {
            key,
            relation: claim.predicate,
            fromName: tuple.subject,
            fromKind: claim.subject.kind,
            toName: tuple.object,
            toKind,
            claims: [claim],
        });
    }
    const edges = [...groups.values()].map((group) => {
        const backing = group.claims;
        const validFrom = backing
            .map((claim) => claim.validFrom)
            .filter((value) => value !== undefined)
            .sort(compare)[0];
        return {
            id: deriveEdgeId(group.key),
            from: deriveEntityId({ kind: group.fromKind, name: group.fromName }),
            relation: group.relation,
            to: deriveEntityId({ kind: group.toKind, name: group.toName }),
            claimIds: backing.map((claim) => claim.id).sort(compare),
            memoryIds: [...new Set(backing.map((claim) => claim.memoryId))].sort(compare),
            confidence: backing.reduce((highest, claim) => Math.max(highest, claim.confidence), 0),
            provenance: backing.every((claim) => isSettled(itemById.get(claim.memoryId)))
                ? "confirmed"
                : "inferred",
            current: backing.some((claim) => claim.status === "active" && isSettled(itemById.get(claim.memoryId))),
            ...(validFrom === undefined ? {} : { validFrom }),
        };
    });
    const sortedEntities = [...entities.values()].sort((left, right) => compare(left.kind, right.kind) ||
        compare(left.name, right.name) ||
        compare(left.id, right.id));
    const sortedEdges = [...edges].sort((left, right) => compare(left.relation, right.relation) ||
        compare(left.from, right.from) ||
        compare(left.to, right.to) ||
        compare(left.id, right.id));
    return { entities: sortedEntities, edges: sortedEdges };
};
//# sourceMappingURL=graph-projector.js.map