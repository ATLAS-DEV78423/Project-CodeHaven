import type { MemoryClaim } from "@codehaven/contracts";

export type CanonicalClaimTuple = { subject: string; predicate: string; object: string };

export const claimTuple = (claim: MemoryClaim): CanonicalClaimTuple => ({
  subject: claim.subject.name,
  predicate: claim.predicate,
  object: typeof claim.object === "string" ? claim.object : claim.object.name,
});

export const claimTupleKey = (tuple: CanonicalClaimTuple): string =>
  `${tuple.subject}|${tuple.predicate}|${tuple.object}`;

export const claimsConflict = (left: MemoryClaim, right: MemoryClaim): boolean => {
  if (left.status !== "active" || right.status !== "active") return false;
  const leftTuple = claimTuple(left);
  const rightTuple = claimTuple(right);
  return (
    leftTuple.subject === rightTuple.subject &&
    leftTuple.predicate === rightTuple.predicate &&
    leftTuple.object !== rightTuple.object
  );
};
