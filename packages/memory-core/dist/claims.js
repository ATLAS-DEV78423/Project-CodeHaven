export const claimTuple = (claim) => ({
    subject: claim.subject.name,
    predicate: claim.predicate,
    object: typeof claim.object === "string" ? claim.object : claim.object.name,
});
export const claimTupleKey = (tuple) => `${tuple.subject}|${tuple.predicate}|${tuple.object}`;
export const claimsConflict = (left, right) => {
    if (left.status !== "active" || right.status !== "active")
        return false;
    const leftTuple = claimTuple(left);
    const rightTuple = claimTuple(right);
    return (leftTuple.subject === rightTuple.subject &&
        leftTuple.predicate === rightTuple.predicate &&
        leftTuple.object !== rightTuple.object);
};
//# sourceMappingURL=claims.js.map