import { claimTuple } from "./claims.js";
import { deriveDeterministicId } from "./ids.js";
const groupCompetingClaims = (claims) => {
    const groups = new Map();
    for (const claim of claims) {
        if (claim.status !== "active")
            continue;
        const tuple = claimTuple(claim);
        const key = `${tuple.subject}|${tuple.predicate}`;
        const group = groups.get(key);
        if (group) {
            group.objects.add(tuple.object);
            group.memoryIds.add(claim.memoryId);
            continue;
        }
        groups.set(key, {
            subject: tuple.subject,
            predicate: tuple.predicate,
            objects: new Set([tuple.object]),
            memoryIds: new Set([claim.memoryId]),
        });
    }
    return [...groups.values()].filter((group) => group.objects.size > 1);
};
export const detectConflicts = (claims, context) => {
    const { workspaceId, openedAt } = context;
    return groupCompetingClaims(claims).map((group) => ({
        conflictSetId: deriveDeterministicId(`conflict|${workspaceId}|${group.subject}|${group.predicate}`),
        workspaceId,
        subject: group.subject,
        predicate: group.predicate,
        memoryIds: [...group.memoryIds].sort(),
        status: "open",
        openedAt,
    }));
};
//# sourceMappingURL=conflicts.js.map