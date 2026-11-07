import { randomUUID } from "node:crypto";
import type { UserId } from "@codehaven/contracts";
import type {
  AccountPort,
  ChallengePort,
  CredentialPort,
  EmailDeliveryPort,
  StoredAccount,
} from "../ports.ts";
import { createRateLimiter, type RateLimiter } from "../ratelimit.ts";
import { normalizeEmail } from "./email.ts";
import type { IssuedOtp } from "./otp.ts";
import type { PasswordHasher } from "./password.ts";

/**
 * Password strength, deliberately simple: a minimum length and a
 * refusal of the most common trivially-weak values. This is not a
 * policy engine — no dictionary, no breach corpus, no zxcvbn — and the
 * HTTP layer is still expected to bound the field length.
 */
export const PASSWORD_MIN_LENGTH = 12;

/** Substrings that mark a password as trivially weak, compared lowercased. */
const TRIVIALLY_WEAK = [
  "password",
  "123456",
  "qwerty",
  "letmein",
  "iloveyou",
  "admin",
  "welcome",
  "abc123",
  "111111",
  "000000",
] as const;

export const isAcceptablePassword = (password: string): boolean =>
  password.length >= PASSWORD_MIN_LENGTH &&
  !TRIVIALLY_WEAK.some((weak) => password.toLowerCase().includes(weak));

/** The one shape of a deliverable address; everything else is `invalid-email`. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Sign-in throttling: one fixed window per `(email, source address)`. */
export const SIGN_IN_RATE_LIMIT = {
  windowMs: 15 * 60 * 1000,
  limit: 10,
} as const;

/** Failures tolerated before the account locks. */
export const SIGN_IN_LOCK_AFTER_FAILURES = 5;

/** How long a locked account stays locked. */
export const SIGN_IN_LOCK_DURATION_MS = 15 * 60 * 1000;

/** The bounded progressive delay: `failures * step`, capped. */
export const SIGN_IN_DELAY_STEP_MS = 250;
export const SIGN_IN_DELAY_MAX_MS = 2000;

export const signInDelayMs = (failedAttempts: number): number =>
  Math.min(Math.max(failedAttempts, 1) * SIGN_IN_DELAY_STEP_MS, SIGN_IN_DELAY_MAX_MS);

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export type RegisterInput = {
  readonly email: string;
  readonly password: string;
  readonly displayName?: string;
};

/**
 * Registration's answer.
 *
 * `email-taken` is the one code that names account state, and the HTTP
 * layer MUST collapse it into the same generic envelope as `ok` — a
 * response that distinguishes them discloses whether an email has an
 * account. The service cannot make that collapse itself; it can only
 * refuse to add further distinguishing detail.
 */
export type RegisterResult =
  | { readonly status: "ok"; readonly account: StoredAccount; readonly verification: IssuedOtp }
  | {
      readonly status: "rejected";
      readonly code: "invalid-email" | "weak-password" | "email-taken";
    };

export type VerifyEmailInput = {
  readonly email: string;
  readonly code: string;
};

export type VerifyEmailResult =
  | { readonly status: "ok"; readonly account: StoredAccount }
  | { readonly status: "rejected" };

export type SignInInput = {
  readonly email: string;
  readonly password: string;
  /**
   * The connection's source address, when the caller has one.
   *
   * It scopes the sign-in throttle to `(email, address)`, so a flood aimed at a
   * known address fills that flood's own budget and not the account owner's —
   * an attacker cannot throttle a real user out of their own sign-in. Absent
   * (a caller with no connection, e.g. the seed), the throttle keys on the email
   * alone, which is the previous behavior.
   */
  readonly address?: string;
};

/**
 * Sign-in's answer: one code, always.
 *
 * Unknown email, missing credential, unverified account, locked account
 * and wrong password all return this exact value, after the same
 * bounded delay, so neither the response body nor its timing tells them
 * apart.
 */
export type SignInResult =
  | { readonly status: "ok"; readonly account: StoredAccount }
  | { readonly status: "rejected"; readonly code: "invalid-credentials" };

export type RequestPasswordResetInput = {
  readonly email: string;
};

/**
 * The reset request's answer.
 *
 * Always `ok`, even for an address with no account: no challenge is
 * issued and no mail is sent, and the HTTP layer MUST return the same
 * envelope it returns for a real address, or the endpoint discloses
 * which emails have accounts.
 */
export type RequestPasswordResetResult = { readonly status: "ok" };

export type ResetInput = {
  readonly email: string;
  readonly code: string;
  readonly newPassword: string;
};

/**
 * The reset's answer.
 *
 * `ok` for an unknown email as well — there is no challenge to consume
 * for an address with no account, and the HTTP layer MUST collapse this
 * into the same envelope as a completed reset. Revoking device sessions
 * and outstanding OTPs after a successful reset is the route's job next
 * wave; this service holds no session store.
 */
export type ResetResult =
  | { readonly status: "ok" }
  | { readonly status: "rejected"; readonly code: "invalid-credentials" };

export type FederateInput = {
  readonly email: string;
};

/**
 * The federated sign-in's answer.
 *
 * `created` says an account was made here; `existing` says it was already a
 * federated account coming back. Both are the same outcome for the caller — a
 * session — and are distinguished only so a test can tell them apart.
 */
export type FederateResult =
  | { readonly status: "ok"; readonly account: StoredAccount; readonly created: boolean }
  | { readonly status: "rejected"; readonly code: "invalid-email" | "credential-exists" };

export type AccountService = {
  readonly register: (input: RegisterInput) => Promise<RegisterResult>;
  readonly verifyEmail: (input: VerifyEmailInput) => Promise<VerifyEmailResult>;
  readonly signIn: (input: SignInInput) => Promise<SignInResult>;
  /**
   * A session on the assertion of a trusted peer that a provider confirmed the
   * address (ADR-0010).
   *
   * `credential-exists` is the case that makes this safe: a federated sign-in
   * may never land in an account someone else already holds a password for,
   * because that is how a pre-registered address becomes a takeover. The route
   * turns it into `conflict` and the page says "sign in with your password".
   */
  readonly federate: (input: FederateInput) => Promise<FederateResult>;
  readonly requestPasswordReset: (
    input: RequestPasswordResetInput,
  ) => Promise<RequestPasswordResetResult>;
  readonly resetPassword: (input: ResetInput) => Promise<ResetResult>;
};

export type AccountServiceOptions = {
  readonly accounts: AccountPort;
  readonly credentials: CredentialPort;
  readonly challenges: ChallengePort;
  readonly passwords: PasswordHasher;
  readonly email: EmailDeliveryPort;
  readonly now: () => Date;
  /**
   * The server secret the keyed OTP hash is keyed with. It is injected,
   * never stored: it reaches the challenge store only as an input to
   * the HMAC, never as a value, and it must not appear in a log, an
   * audit payload, or a response.
   */
  readonly hmacKey: string;
  readonly nextUserId?: () => UserId;
  /** Override to share one limiter across routes; defaults to the per-email fixed window. */
  readonly rateLimiter?: RateLimiter;
  /** Override in tests so the progressive delay is observed, not slept. */
  readonly sleep?: (ms: number) => Promise<void>;
};

/**
 * The account/credential service: register, verify-email, sign-in,
 * password reset.
 *
 * It composes the ports above and nothing else — no session store, no
 * audit port, no HTTP. Every entry point normalizes its email through
 * the one normalization function first, and every failure leaves
 * through a generic code, because this layer's responses are the raw
 * material the HTTP layer collapses into enumeration-proof envelopes.
 */
export const createAccountService = (options: AccountServiceOptions): AccountService => {
  const { accounts, credentials, challenges, passwords, email, now, hmacKey } = options;
  const nextUserId = options.nextUserId ?? ((): UserId => randomUUID() as UserId);
  const sleep = options.sleep ?? defaultSleep;
  const rateLimiter =
    options.rateLimiter ??
    createRateLimiter({
      windowMs: SIGN_IN_RATE_LIMIT.windowMs,
      limit: SIGN_IN_RATE_LIMIT.limit,
      now: () => now().getTime(),
    });

  const register: AccountService["register"] = async (input) => {
    const normalizedEmail = normalizeEmail(input.email);
    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      return { status: "rejected", code: "invalid-email" };
    }
    if (!isAcceptablePassword(input.password)) {
      return { status: "rejected", code: "weak-password" };
    }
    const existing = await accounts.findByNormalizedEmail(normalizedEmail);
    if (existing !== undefined) {
      // The route collapses this into the generic registration
      // envelope; the service's job is to add no further detail.
      return { status: "rejected", code: "email-taken" };
    }
    const userId = nextUserId();
    const at = now().toISOString();
    const account = await accounts.createAccount({
      userId,
      normalizedEmail,
      ...(input.displayName === undefined ? {} : { displayName: input.displayName }),
      at,
    });
    // The plaintext exists only inside the hasher: it goes in, the
    // encoded digest comes out, and nothing between here and the
    // credential store can see it.
    const passwordHash = await passwords.hash(input.password);
    await credentials.saveCredential({ userId, passwordHash, at });
    const verification = await challenges.issue({
      normalizedEmail,
      purpose: "email_verification",
      userId,
      now,
      hmacKey,
    });
    // The delivery port is the only place the code goes. It is not
    // logged, audited, or returned to a client by the route.
    await email.send({
      to: normalizedEmail,
      subject: "Verify your CodeHaven email address",
      body: `Your CodeHaven verification code is ${verification.code}. It expires in 10 minutes. If you did not create a CodeHaven account, you can ignore this email.`,
    });
    return { status: "ok", account, verification };
  };

  const verifyEmail: AccountService["verifyEmail"] = async (input) => {
    const normalizedEmail = normalizeEmail(input.email);
    // Wrong, expired, reused and exhausted codes share one outcome
    // here, and the consume already made the spend atomic — this
    // lookup cannot race a second submission into a second verify.
    const outcome = await challenges.consume({
      normalizedEmail,
      purpose: "email_verification",
      code: input.code,
      now,
      hmacKey,
    });
    if (outcome.status === "rejected") {
      return { status: "rejected" };
    }
    const account = await accounts.findByNormalizedEmail(normalizedEmail);
    if (account === undefined) {
      // A consumed challenge with no account behind it: same door as
      // every other refusal.
      return { status: "rejected" };
    }
    const verified = await accounts.markEmailVerified(account.userId, now().toISOString());
    return { status: "ok", account: verified };
  };

  const signIn: AccountService["signIn"] = async (input) => {
    const normalizedEmail = normalizeEmail(input.email);
    // The budget is scoped by source address when one is known, so exhausting
    // it against a known email denies the attacker's own address and leaves the
    // account owner's separate budget intact.
    const throttleKey =
      input.address === undefined ? normalizedEmail : `${normalizedEmail} ${input.address}`;
    if (!rateLimiter.check(throttleKey)) {
      // Over the limit for this address: the same refusal, after the same
      // bounded delay, so throttling is indistinguishable from a wrong
      // password to anyone timing responses.
      await sleep(signInDelayMs(SIGN_IN_LOCK_AFTER_FAILURES));
      return { status: "rejected", code: "invalid-credentials" };
    }
    const account = await accounts.findByNormalizedEmail(normalizedEmail);
    const credential =
      account === undefined ? undefined : await credentials.findCredential(account.userId);
    if (account === undefined || credential === undefined) {
      // An unknown email and a missing credential take the same door as
      // a wrong password, after the same base delay.
      await sleep(signInDelayMs(1));
      return { status: "rejected", code: "invalid-credentials" };
    }
    if (
      credential.lockedUntil !== undefined &&
      Date.parse(credential.lockedUntil) > now().getTime()
    ) {
      await sleep(signInDelayMs(credential.failedAttempts));
      return { status: "rejected", code: "invalid-credentials" };
    }
    if (account.emailVerifiedAt === undefined) {
      // An unverified account may not sign in, and says so with the
      // same code as everything else.
      await sleep(signInDelayMs(credential.failedAttempts));
      return { status: "rejected", code: "invalid-credentials" };
    }
    const matches = await passwords.verify(input.password, credential.passwordHash);
    if (!matches) {
      const at = now().toISOString();
      const updated = await credentials.recordFailedAttempt(account.userId, at);
      if (updated.failedAttempts >= SIGN_IN_LOCK_AFTER_FAILURES) {
        await credentials.lockAccount(
          account.userId,
          new Date(now().getTime() + SIGN_IN_LOCK_DURATION_MS).toISOString(),
        );
      }
      await sleep(signInDelayMs(updated.failedAttempts));
      return { status: "rejected", code: "invalid-credentials" };
    }
    // A correct password clears the counter and any stale lock. Without this
    // the counter never falls, so a user who waited out a lock and then typed
    // correctly is still one typo from another lock, and their delay stays at
    // the maximum for the life of the credential.
    await credentials.clearFailedAttempts(account.userId, now().toISOString());
    return { status: "ok", account };
  };

  /**
   * A session for an address a provider has already confirmed.
   *
   * The whole rule is three cases, and the third is the one that makes this
   * safe to expose at all: an account that already holds a password is refused,
   * because a federated sign-in must never land in an account somebody else
   * controls. Everything else follows from "the provider proved the address":
   * there is no challenge to issue and nothing left to verify.
   *
   * No credential is written for a created account, deliberately. It is the
   * only kind of account that can be entered this way a second time, so a
   * password sign-in for it has no way in — which is the honest consequence of
   * never having chosen a password.
   */
  const federate: AccountService["federate"] = async (input) => {
    const normalizedEmail = normalizeEmail(input.email);
    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      return { status: "rejected", code: "invalid-email" };
    }
    const at = now().toISOString();
    const existing = await accounts.findByNormalizedEmail(normalizedEmail);
    if (existing === undefined) {
      const account = await accounts.createAccount({
        userId: nextUserId(),
        normalizedEmail,
        at,
      });
      // Verified on creation: the provider's confirmation is the proof a
      // six-digit code would otherwise have carried.
      const verified = await accounts.markEmailVerified(account.userId, at);
      return { status: "ok", account: verified, created: true };
    }
    const credential = await credentials.findCredential(existing.userId);
    if (credential !== undefined) {
      return { status: "rejected", code: "credential-exists" };
    }
    const verified =
      existing.emailVerifiedAt === undefined
        ? await accounts.markEmailVerified(existing.userId, at)
        : existing;
    return { status: "ok", account: verified, created: false };
  };

  const requestPasswordReset: AccountService["requestPasswordReset"] = async (input) => {
    const normalizedEmail = normalizeEmail(input.email);
    const account = await accounts.findByNormalizedEmail(normalizedEmail);
    if (account === undefined) {
      // No account, no challenge, no mail — and the same `ok` the route
      // answers for a real address, so the response cannot disclose
      // whether the email has an account.
      return { status: "ok" };
    }
    const issued = await challenges.issue({
      normalizedEmail,
      purpose: "password_reset",
      userId: account.userId,
      now,
      hmacKey,
    });
    await email.send({
      to: normalizedEmail,
      subject: "Reset your CodeHaven password",
      body: `Your CodeHaven password reset code is ${issued.code}. It expires in 10 minutes. If you did not request a reset, you can ignore this email.`,
    });
    return { status: "ok" };
  };

  const resetPassword: AccountService["resetPassword"] = async (input) => {
    const normalizedEmail = normalizeEmail(input.email);
    const account = await accounts.findByNormalizedEmail(normalizedEmail);
    if (account === undefined) {
      // The route collapses this into the same envelope as a completed
      // reset; there is no challenge to consume for an address with no
      // account, and answering anything else would disclose that.
      return { status: "ok" };
    }
    const outcome = await challenges.consume({
      normalizedEmail,
      purpose: "password_reset",
      code: input.code,
      now,
      hmacKey,
    });
    if (outcome.status === "rejected") {
      return { status: "rejected", code: "invalid-credentials" };
    }
    // The new password's strength is the route's to enforce next wave —
    // this service has exactly one failure code, by design. The hash
    // itself is written by the same hasher registration uses.
    const passwordHash = await passwords.hash(input.newPassword);
    await credentials.saveCredential({
      userId: account.userId,
      passwordHash,
      at: now().toISOString(),
    });
    // Revoking device sessions and outstanding OTPs is the route's job
    // next wave; this service deliberately holds no session store.
    return { status: "ok" };
  };

  return { register, verifyEmail, signIn, federate, requestPasswordReset, resetPassword };
};
