import { randomUUID } from "node:crypto";
import {
  generateOtpCode,
  OTP_MAX_ATTEMPTS,
  OTP_TTL_MS,
  type OtpPurpose,
  otpCodeHmac,
  otpCodeMatches,
} from "../credentials/otp.ts";
import type {
  AccountPort,
  ChallengePort,
  CredentialPort,
  StoredAccount,
  StoredChallenge,
  StoredCredential,
} from "../ports.ts";

/**
 * The in-memory reference implementations of the account-side ports.
 *
 * They are the executable statement of those port contracts, in the
 * style of the other in-memory adapters: every method is one
 * synchronous step over one map, and the tests import them instead of
 * re-declaring stores of their own. `consume` below is the in-memory
 * twin of the guarded `update` a Postgres adapter runs: the
 * decide-and-mark runs as one synchronous step with no `await` between
 * the read and the write, so two concurrent verifications of one code
 * cannot interleave — the second observes the first's spend.
 */

/** An `AccountPort` backed by one map, keyed by the normalized email. */
export type MemoryAccountPort = AccountPort & {
  /** Live records, keyed by normalized email. */
  readonly accounts: Map<string, StoredAccount>;
};

export const createMemoryAccountPort = (): MemoryAccountPort => {
  const accounts = new Map<string, StoredAccount>();
  return {
    accounts,
    // The key is already normalized — the service's one normalization
    // function is the only way an address reaches this port — so the
    // map's equality is the case-insensitive uniqueness the database's
    // unique index enforces.
    findByNormalizedEmail: async (normalizedEmail) => accounts.get(normalizedEmail),
    findById: async (userId) => {
      for (const account of accounts.values()) {
        if (account.userId === userId) return account;
      }
      return undefined;
    },
    createAccount: async (input) => {
      const account: StoredAccount = {
        userId: input.userId,
        normalizedEmail: input.normalizedEmail,
        ...(input.displayName === undefined ? {} : { displayName: input.displayName }),
        createdAt: input.at,
      };
      accounts.set(input.normalizedEmail, account);
      return account;
    },
    markEmailVerified: async (userId, at) => {
      for (const [key, account] of accounts) {
        if (account.userId === userId) {
          const verified: StoredAccount = { ...account, emailVerifiedAt: at };
          accounts.set(key, verified);
          return verified;
        }
      }
      // Unreachable through the service: verification consumes a
      // challenge the service issued for an account it had just read.
      throw new Error(`markEmailVerified: no account for user ${userId}`);
    },
    updateProfile: async ({ userId, displayName }) => {
      for (const [key, account] of accounts) {
        if (account.userId === userId) {
          const updated: StoredAccount = { ...account, displayName };
          accounts.set(key, updated);
          return updated;
        }
      }
      // Unreachable through the route: it authenticates first, so the account
      // it names is the one that signed in.
      throw new Error(`updateProfile: no account for user ${userId}`);
    },
  };
};

/** A `CredentialPort` backed by one map, keyed by user id. */
export type MemoryCredentialPort = CredentialPort & {
  /** Live records, keyed by user id. */
  readonly credentials: Map<string, StoredCredential>;
};

export const createMemoryCredentialPort = (): MemoryCredentialPort => {
  const credentials = new Map<string, StoredCredential>();
  return {
    credentials,
    // Registration and password reset both land here: a fresh row with
    // the failure count at zero, which is also how a reset clears a
    // lockout.
    saveCredential: async (input) => {
      const stored: StoredCredential = {
        userId: input.userId,
        passwordHash: input.passwordHash,
        passwordChangedAt: input.at,
        failedAttempts: 0,
      };
      credentials.set(input.userId, stored);
      return stored;
    },
    findCredential: async (userId) => credentials.get(userId),
    recordFailedAttempt: async (userId, at) => {
      const current = credentials.get(userId);
      // The service calls this only after `findCredential` proved the
      // row exists; a missing row is answered fail-closed with an
      // empty hash, which can never verify.
      const updated: StoredCredential = {
        userId,
        passwordHash: current?.passwordHash ?? "",
        passwordChangedAt: current?.passwordChangedAt ?? at,
        failedAttempts: (current?.failedAttempts ?? 0) + 1,
        ...(current?.lockedUntil === undefined ? {} : { lockedUntil: current.lockedUntil }),
      };
      credentials.set(userId, updated);
      return updated;
    },
    lockAccount: async (userId, until) => {
      const current = credentials.get(userId);
      const updated: StoredCredential = {
        userId,
        passwordHash: current?.passwordHash ?? "",
        passwordChangedAt: current?.passwordChangedAt ?? until,
        failedAttempts: current?.failedAttempts ?? 0,
        lockedUntil: until,
      };
      credentials.set(userId, updated);
      return updated;
    },
    clearFailedAttempts: async (userId, at) => {
      const current = credentials.get(userId);
      const updated: StoredCredential = {
        userId,
        passwordHash: current?.passwordHash ?? "",
        passwordChangedAt: current?.passwordChangedAt ?? at,
        failedAttempts: 0,
      };
      credentials.set(userId, updated);
      return updated;
    },
  };
};

/** A `ChallengePort` backed by one map, plus the state tests assert against. */
export type MemoryChallengePort = ChallengePort & {
  /** Live records, keyed by challenge id. */
  readonly challenges: Map<string, StoredChallenge>;
};

export const createMemoryChallengePort = (options?: {
  readonly nextId?: () => string;
}): MemoryChallengePort => {
  const challenges = new Map<string, StoredChallenge>();
  const nextId = options?.nextId ?? ((): string => randomUUID());

  /** The one live row for an (email, purpose) pair, if any. */
  const liveFor = (normalizedEmail: string, purpose: OtpPurpose): StoredChallenge | undefined => {
    for (const challenge of challenges.values()) {
      if (
        challenge.normalizedEmail === normalizedEmail &&
        challenge.purpose === purpose &&
        challenge.consumedAt === undefined
      ) {
        return challenge;
      }
    }
    return undefined;
  };

  return {
    challenges,
    issue: async ({ normalizedEmail, purpose, userId, now, hmacKey, ttlMs }) => {
      // Invalidate older challenges for the same (email, purpose): the
      // migration's index exists for exactly this delete, and a
      // superseded code must never verify afterwards.
      for (const [id, challenge] of challenges) {
        if (challenge.normalizedEmail === normalizedEmail && challenge.purpose === purpose) {
          challenges.delete(id);
        }
      }
      const code = generateOtpCode();
      const challengeId = nextId();
      const issuedAt = now();
      const stored: StoredChallenge = {
        challengeId,
        normalizedEmail,
        purpose,
        ...(userId === undefined ? {} : { userId }),
        // The keyed hash is the only trace of the code this row keeps.
        codeHash: otpCodeHmac(code, hmacKey),
        expiresAt: new Date(issuedAt.getTime() + (ttlMs ?? OTP_TTL_MS)).toISOString(),
        attemptCount: 0,
        createdAt: issuedAt.toISOString(),
      };
      challenges.set(challengeId, stored);
      return { challengeId, code, expiresAt: stored.expiresAt };
    },
    consume: async ({ normalizedEmail, purpose, code, now, hmacKey, maxAttempts }) => {
      const challenge = liveFor(normalizedEmail, purpose);
      if (challenge === undefined) {
        // Unknown, superseded by a newer issue, or already consumed:
        // one outcome, no reason.
        return { status: "rejected" };
      }
      // The atomic consume. Everything from the lookup to the write
      // runs without an await — the HMAC is synchronous — so two
      // concurrent consumes of one code cannot interleave: the first
      // marks the row consumed and the second's lookup finds nothing
      // live. A Postgres adapter gets the same guarantee from one
      // guarded `update ... where consumed_at is null returning *`.
      if (!otpCodeMatches(code, challenge.codeHash, hmacKey)) {
        const bumped: StoredChallenge = {
          ...challenge,
          attemptCount: challenge.attemptCount + 1,
        };
        challenges.set(challenge.challengeId, bumped);
        return { status: "rejected" };
      }
      if (Date.parse(challenge.expiresAt) <= now().getTime()) {
        return { status: "rejected" };
      }
      if (challenge.attemptCount >= (maxAttempts ?? OTP_MAX_ATTEMPTS)) {
        return { status: "rejected" };
      }
      const consumed: StoredChallenge = {
        ...challenge,
        consumedAt: now().toISOString(),
      };
      challenges.set(challenge.challengeId, consumed);
      return { status: "verified", challengeId: challenge.challengeId };
    },
    // Password reset runs this: every row for the address goes, whatever
    // its purpose, so no code mailed before the reset survives it. The
    // Postgres twin is one address-keyed delete.
    invalidateAll: async (normalizedEmail) => {
      for (const [id, challenge] of challenges) {
        if (challenge.normalizedEmail === normalizedEmail) {
          challenges.delete(id);
        }
      }
    },
  };
};
