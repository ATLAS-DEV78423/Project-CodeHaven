// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so the deterministic id hashing can use node:crypto.
/// <reference types="node" />
import { createHash } from "node:crypto";
export const deriveDeterministicId = (canonical) => {
    const hex = createHash("sha256").update(canonical, "utf8").digest("hex").slice(0, 32);
    return [
        hex.slice(0, 8),
        hex.slice(8, 12),
        hex.slice(12, 16),
        hex.slice(16, 20),
        hex.slice(20, 32),
    ].join("-");
};
export const deriveEntityId = (entity) => deriveDeterministicId(`entity|${entity.kind}|${entity.name}`);
export const deriveClaimId = (memoryId, tupleKey) => deriveDeterministicId(`claim|${memoryId}|${tupleKey}`);
export const deriveEdgeId = (tupleKey) => deriveDeterministicId(`edge|${tupleKey}`);
//# sourceMappingURL=ids.js.map