import { timingSafeEqual } from "node:crypto";
/**
 * Compare two tokens in constant time. A length mismatch never matches and never throws.
 */
export const tokensMatch = (expected, presented) => {
    const expectedBytes = Buffer.from(expected, "utf8");
    const presentedBytes = Buffer.from(presented, "utf8");
    if (expectedBytes.length !== presentedBytes.length) {
        return false;
    }
    return timingSafeEqual(expectedBytes, presentedBytes);
};
//# sourceMappingURL=auth.js.map