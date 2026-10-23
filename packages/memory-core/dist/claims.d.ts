import type { MemoryClaim } from "@codehaven/contracts";
export type CanonicalClaimTuple = {
    subject: string;
    predicate: string;
    object: string;
};
export declare const claimTuple: (claim: MemoryClaim) => CanonicalClaimTuple;
export declare const claimTupleKey: (tuple: CanonicalClaimTuple) => string;
export declare const claimsConflict: (left: MemoryClaim, right: MemoryClaim) => boolean;
//# sourceMappingURL=claims.d.ts.map