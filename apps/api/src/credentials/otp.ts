import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

/**
 * What a one-time code is for.
 *
 * The purpose is part of the challenge's identity: a code issued for
 * `password_reset` cannot verify an email address, and a `step_up` code
 * cannot sign anyone in. The purpose travels with the challenge from
 * issue to consume, so a code captured from one flow is dead in every
 * other. The closed union mirrors the `purpose` check constraint on
 * `email_challenges`.
 */
export type OtpPurpose = "email_verification" | "password_reset" | "step_up" | "login";

/** Six decimal digits: the doc's short, human-typeable code. */
export const OTP_LENGTH = 6;

/** The doc's recommended lifetime: ten minutes. */
export const OTP_TTL_MS = 10 * 60 * 1000;

/** Wrong guesses allowed before the challenge dies, right code included. */
export const OTP_MAX_ATTEMPTS = 5;

/**
 * A freshly issued challenge.
 *
 * `code` is returned exactly once, here, and goes to the delivery port
 * and nowhere else — not to a store, a log, an audit event, or a
 * response body. `challengeId` names the stored row, whose only trace of
 * the code is its keyed hash.
 */
export type IssuedOtp = {
  readonly challengeId: string;
  readonly code: string;
  readonly expiresAt: string;
};

/**
 * The one consume outcome.
 *
 * Wrong, expired, reused and attempt-exhausted codes share this single
 * `rejected`: a caller — and anyone observing the response — cannot tell
 * the four apart, which is what keeps a verification endpoint from
 * becoming an oracle.
 */
export type OtpOutcome =
  | { readonly status: "verified"; readonly challengeId: string }
  | { readonly status: "rejected" };

/**
 * A cryptographically random six-digit code.
 *
 * `randomInt` draws from the CSPRNG, so the code is uniform over
 * 000000–999999 and unpredictable from previous codes. Leading zeros
 * are kept: the code is a string, never a number.
 */
export const generateOtpCode = (): string => {
  const value = randomInt(0, 10 ** OTP_LENGTH);
  return value.toString().padStart(OTP_LENGTH, "0");
};

/**
 * The keyed hash a challenge stores: HMAC-SHA256 over the code with the
 * server secret.
 *
 * The key is the whole point. A six-digit code has 10^6 possibilities,
 * so an unkeyed digest in a leaked table is reversible by brute force
 * in seconds — anyone holding the table recovers every live code. The
 * HMAC makes the table useless without the key, and the key never
 * reaches the database, a log, or a response.
 */
export const otpCodeHmac = (code: string, hmacKey: string): string =>
  createHmac("sha256", hmacKey).update(code, "utf8").digest("hex");

/**
 * Constant-time comparison of a presented code against a stored keyed
 * hash.
 *
 * `timingSafeEqual` keeps the comparison from leaking how many leading
 * characters matched. A length mismatch short-circuits first because
 * `timingSafeEqual` throws on unequal buffers, and a length difference
 * is not a secret — both sides are 64 hex characters when the stored
 * hash is well-formed.
 */
export const otpCodeMatches = (code: string, codeHash: string, hmacKey: string): boolean => {
  const computed = Buffer.from(otpCodeHmac(code, hmacKey), "utf8");
  const stored = Buffer.from(codeHash, "utf8");
  if (computed.length !== stored.length) {
    return false;
  }
  return timingSafeEqual(computed, stored);
};
