// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so node:crypto and Buffer resolve.
/// <reference types="node" />
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The one HMAC signer in this repository.
 *
 * WHY IT IS ITS OWN MODULE
 *
 * Two credentials are signed here — a realtime ticket and a lane capability —
 * and they differ only in what they claim. A second signer would be a second
 * implementation of the rule "base64url(payload).base64url(HMAC-SHA256(payload))",
 * and two implementations of one rule is how this repository's worst drift
 * started: one of them is the permissive one.
 *
 * So the mechanism lives here, once, and the two callers bring their own
 * claims. `apps/api/src/realtime.ts` and `apps/api/src/lane-capability.ts` are
 * the only two users, and neither of them signs anything by itself.
 */

/**
 * base64url(HMAC-SHA256(payload, secret)).
 *
 * The signature covers the ENCODED payload — the exact text that travels — so
 * re-encoding the JSON differently cannot produce a different signature over
 * the same claims.
 */
export const signPayload = (payload: string, secret: string): string =>
  createHmac("sha256", secret).update(payload, "utf8").digest("base64url");

/**
 * The payload of a signed token, or `undefined` when the token is not one this
 * server signed.
 *
 * Every failure leaves through the same `undefined`: a string with no dot, one
 * with three segments, a signature that does not match, and a secret this
 * server does not hold. The caller cannot tell which check failed, so this
 * cannot be used as an oracle for a token's structure.
 *
 * The comparison is `timingSafeEqual` after a length guard, because
 * `timingSafeEqual` throws on unequal buffers and a length difference is not a
 * secret — both sides are 43 characters when the signature is well-formed.
 */
export const verifySignedPayload = (
  token: string,
  secret: string,
  maxLength: number,
): string | undefined => {
  if (typeof token !== "string" || token.length === 0 || token.length > maxLength) {
    return undefined;
  }
  const separator = token.indexOf(".");
  // Exactly one dot: two segments, both non-empty. `lastIndexOf` catches the
  // `a.b.c` shape a plain split would happily accept as a payload and a
  // signature with a dot in it.
  if (separator <= 0 || separator !== token.lastIndexOf(".")) {
    return undefined;
  }
  const payload = token.slice(0, separator);
  const signature = token.slice(separator + 1);
  const expected = Buffer.from(signPayload(payload, secret), "utf8");
  const given = Buffer.from(signature, "utf8");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return undefined;
  }
  return payload;
};
