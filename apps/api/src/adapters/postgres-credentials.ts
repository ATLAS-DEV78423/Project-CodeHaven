import { randomUUID } from "node:crypto";
import type { UserId } from "@codehaven/contracts";
import type { Pool } from "pg";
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
  StoredCredential,
} from "../ports.ts";
import { inTransaction } from "./postgres-context.ts";

/**
 * The account-side ports against Postgres.
 *
 * None of these tables carries a row-level security policy, and that is
 * deliberate rather than an omission: `users`, `account_credentials` and
 * `email_challenges` are the authentication path. Sign-in resolves an account
 * by address and reads its credential BEFORE a workspace has been selected, so
 * `codehaven.workspace_id` is still unset; a workspace-keyed policy on any of
 * them would match no rows and lock every caller out. They are account-scoped,
 * not workspace-scoped — 0004's header says so — and no workspace-scoped action
 * is ever decided by reading a password hash or a challenge code.
 *
 * Without policies there is no context to set, but atomicity still matters in
 * two places: issuing a challenge is a delete plus an insert, and consuming one
 * is a guarded update that must be the single arbiter between two concurrent
 * verifications.
 */

type AccountRow = {
  readonly id: string;
  readonly normalized_email: string;
  readonly display_name: string | null;
  readonly email_verified_at: Date | null;
  readonly created_at: Date;
};

/**
 * The account projection, with the address normalized on the way out.
 *
 * `users` stores one address in `email`, written in the form `normalizeEmail`
 * produced — trimmed and lowercased. Reading `lower(email)` back is what makes
 * `normalizedEmail` a fact about the row rather than a second column that could
 * drift from it, and 0001's `users_email_lower_key` on `lower(email)` is the
 * index both the lookup and this expression use.
 */
const SELECT_ACCOUNT = `select id, lower(email) as normalized_email, display_name, email_verified_at, created_at
  from users`;

const RETURNING_ACCOUNT = `id, lower(email) as normalized_email, display_name, email_verified_at, created_at`;

const toStoredAccount = (row: AccountRow): StoredAccount => ({
  userId: row.id as UserId,
  normalizedEmail: row.normalized_email,
  ...(row.display_name === null ? {} : { displayName: row.display_name }),
  ...(row.email_verified_at === null
    ? {}
    : { emailVerifiedAt: row.email_verified_at.toISOString() }),
  createdAt: row.created_at.toISOString(),
});

type CredentialRow = {
  readonly user_id: string;
  readonly password_hash: string;
  readonly password_changed_at: Date;
  readonly failed_attempts: number;
  readonly locked_until: Date | null;
};

const SELECT_CREDENTIAL = `select user_id, password_hash, password_changed_at, failed_attempts, locked_until
  from account_credentials`;

const toStoredCredential = (row: CredentialRow): StoredCredential => ({
  userId: row.user_id as UserId,
  passwordHash: row.password_hash,
  passwordChangedAt: row.password_changed_at.toISOString(),
  failedAttempts: row.failed_attempts,
  ...(row.locked_until === null ? {} : { lockedUntil: row.locked_until.toISOString() }),
});

type ChallengeRow = {
  readonly id: string;
  readonly user_id: string | null;
  readonly normalized_email: string;
  readonly purpose: OtpPurpose;
  readonly code_hash: string;
  readonly expires_at: Date;
  readonly consumed_at: Date | null;
  readonly attempt_count: number;
  readonly created_at: Date;
};

const SELECT_CHALLENGE = `select id, user_id, normalized_email, purpose, code_hash,
       expires_at, consumed_at, attempt_count, created_at
  from email_challenges`;

export type PostgresCredentialPorts = {
  readonly accounts: AccountPort;
  readonly credentials: CredentialPort;
  readonly challenges: ChallengePort;
};

export const createPostgresCredentialPorts = (options: {
  readonly pool: Pool;
  /** Row ids the ports do not supply. Injected so a test can pin them. */
  readonly nextId?: () => string;
}): PostgresCredentialPorts => {
  const { pool } = options;
  const nextId = options.nextId ?? ((): string => randomUUID());

  const accounts: AccountPort = {
    findByNormalizedEmail: async (normalizedEmail) => {
      // The one indexed equality lookup, on 0001's `lower(email)` index. The
      // service normalizes with trim+lowercase before every call and
      // `createAccount` stores that form, so the comparison is exact — and the
      // unique index behind it is what makes registration case-insensitively
      // unique rather than merely case-insensitive on read.
      const result = await pool.query<AccountRow>(`${SELECT_ACCOUNT} where lower(email) = $1`, [
        normalizedEmail,
      ]);
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredAccount(row);
    },

    findById: async (userId) => {
      const result = await pool.query<AccountRow>(`${SELECT_ACCOUNT} where id = $1`, [userId]);
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredAccount(row);
    },

    createAccount: async (input) => {
      // One address, stored in the normalized form the service supplied.
      const result = await pool.query<AccountRow>(
        `insert into users (id, email, display_name, created_at)
values ($1, $2, $3, $4)
returning ${RETURNING_ACCOUNT}`,
        [input.userId, input.normalizedEmail, input.displayName ?? null, input.at],
      );
      const row = result.rows[0];
      if (row === undefined) {
        throw new Error("createAccount: the insert returned no row");
      }
      return toStoredAccount(row);
    },

    markEmailVerified: async (userId, at) => {
      const result = await pool.query<AccountRow>(
        `update users set email_verified_at = $2, updated_at = now()
 where id = $1
returning ${RETURNING_ACCOUNT}`,
        [userId, at],
      );
      const row = result.rows[0];
      if (row === undefined) {
        // Unreachable through the service: verification consumes a challenge
        // the service issued for an account it had just read. The in-memory
        // adapter throws here too, so both adapters fail the same way.
        throw new Error(`markEmailVerified: no account for user ${userId}`);
      }
      return toStoredAccount(row);
    },

    updateProfile: async (input) => {
      // The one editable field. `email` is the identity and `avatar_url` has no
      // upload path, so neither is written here.
      const result = await pool.query<AccountRow>(
        `update users set display_name = $2, updated_at = $3
 where id = $1
returning ${RETURNING_ACCOUNT}`,
        [input.userId, input.displayName, input.at],
      );
      const row = result.rows[0];
      if (row === undefined) {
        throw new Error(`updateProfile: no account for user ${input.userId}`);
      }
      return toStoredAccount(row);
    },
  };

  const credentials: CredentialPort = {
    saveCredential: async (input) => {
      // Registration and password reset both land here. The upsert writes a
      // fresh row with the failure count at zero and no lock, which is how a
      // reset clears a lockout without a second statement.
      const result = await pool.query<CredentialRow>(
        `insert into account_credentials (id, user_id, password_hash, password_changed_at)
values ($1, $2, $3, $4)
on conflict (user_id) do update set
  password_hash = excluded.password_hash,
  password_changed_at = excluded.password_changed_at,
  failed_attempts = 0,
  locked_until = null,
  updated_at = now()
returning user_id, password_hash, password_changed_at, failed_attempts, locked_until`,
        [nextId(), input.userId, input.passwordHash, input.at],
      );
      const row = result.rows[0];
      if (row === undefined) {
        throw new Error("saveCredential: the upsert returned no row");
      }
      return toStoredCredential(row);
    },

    findCredential: async (userId) => {
      const result = await pool.query<CredentialRow>(`${SELECT_CREDENTIAL} where user_id = $1`, [
        userId,
      ]);
      const row = result.rows[0];
      return row === undefined ? undefined : toStoredCredential(row);
    },

    recordFailedAttempt: async (userId, at) => {
      const result = await pool.query<CredentialRow>(
        `update account_credentials
   set failed_attempts = failed_attempts + 1, updated_at = now()
 where user_id = $1
returning user_id, password_hash, password_changed_at, failed_attempts, locked_until`,
        [userId],
      );
      const row = result.rows[0];
      if (row === undefined) {
        // The service calls this only after `findCredential` proved the row
        // exists, so this is a programming error rather than a state. It
        // answers the same fail-closed record the in-memory adapter
        // synthesizes — an empty hash can never verify — instead of throwing,
        // so both adapters keep the port's shape.
        return {
          userId,
          passwordHash: "",
          passwordChangedAt: at,
          failedAttempts: 1,
        };
      }
      return toStoredCredential(row);
    },

    lockAccount: async (userId, until) => {
      const result = await pool.query<CredentialRow>(
        `update account_credentials set locked_until = $2, updated_at = now()
 where user_id = $1
returning user_id, password_hash, password_changed_at, failed_attempts, locked_until`,
        [userId, until],
      );
      const row = result.rows[0];
      if (row === undefined) {
        return {
          userId,
          passwordHash: "",
          passwordChangedAt: until,
          failedAttempts: 0,
          lockedUntil: until,
        };
      }
      return toStoredCredential(row);
    },

    clearFailedAttempts: async (userId, at) => {
      // Clearing the counter alone is not enough: a user who mistyped, waited
      // out the lock and then signed in correctly must also lose the lock,
      // or their next typo locks them again immediately.
      const result = await pool.query<CredentialRow>(
        `update account_credentials
   set failed_attempts = 0, locked_until = null, updated_at = now()
 where user_id = $1
returning user_id, password_hash, password_changed_at, failed_attempts, locked_until`,
        [userId],
      );
      const row = result.rows[0];
      if (row === undefined) {
        return { userId, passwordHash: "", passwordChangedAt: at, failedAttempts: 0 };
      }
      return toStoredCredential(row);
    },
  };

  const challenges: ChallengePort = {
    issue: async ({ normalizedEmail, purpose, userId, now, hmacKey, ttlMs }) => {
      const code = generateOtpCode();
      const challengeId = nextId();
      const issuedAt = now();
      const expiresAt = new Date(issuedAt.getTime() + (ttlMs ?? OTP_TTL_MS)).toISOString();

      // One transaction: the superseded rows must be gone before the new one
      // lands, or a verification racing this issue could read the old code
      // after it was supposed to be invalid.
      await inTransaction(pool, async (client) => {
        await client.query(
          `delete from email_challenges where normalized_email = $1 and purpose = $2`,
          [normalizedEmail, purpose],
        );
        await client.query(
          `insert into email_challenges (id, user_id, normalized_email, purpose, code_hash, expires_at, created_at)
values ($1, $2, $3, $4, $5, $6, $7)`,
          [
            challengeId,
            userId ?? null,
            normalizedEmail,
            purpose,
            // The keyed hash is the only trace of the code this row keeps.
            otpCodeHmac(code, hmacKey),
            expiresAt,
            issuedAt.toISOString(),
          ],
        );
      });

      // The raw code travels once, to the delivery port, and never to a store.
      return { challengeId, code, expiresAt };
    },

    consume: async ({ normalizedEmail, purpose, code, now, hmacKey, maxAttempts }) => {
      // The live row for this (email, purpose): the newest unconsumed one.
      const live = await pool.query<ChallengeRow>(
        `${SELECT_CHALLENGE}
  where normalized_email = $1 and purpose = $2 and consumed_at is null
  order by created_at desc, id desc
  limit 1`,
        [normalizedEmail, purpose],
      );
      const challenge = live.rows[0];
      if (challenge === undefined) {
        // Unknown, superseded by a newer issue, or already consumed: one
        // outcome, no reason.
        return { status: "rejected" };
      }

      // A wrong code spends an attempt, which is what bounds guessing. The
      // order matches the in-memory adapter exactly, so a wrong code on an
      // expired challenge bumps the count there and here alike.
      if (!otpCodeMatches(code, challenge.code_hash, hmacKey)) {
        await pool.query(
          `update email_challenges set attempt_count = attempt_count + 1 where id = $1`,
          [challenge.id],
        );
        return { status: "rejected" };
      }
      if (challenge.expires_at.getTime() <= now().getTime()) {
        return { status: "rejected" };
      }
      if (challenge.attempt_count >= (maxAttempts ?? OTP_MAX_ATTEMPTS)) {
        return { status: "rejected" };
      }

      // The atomic consume. `consumed_at is null` in the WHERE clause is the
      // compare-and-swap: two concurrent verifications of one code both reach
      // here, exactly one update matches a row, and the loser is rejected. A
      // read-then-write would let both succeed.
      const spent = await pool.query(
        `update email_challenges set consumed_at = $2 where id = $1 and consumed_at is null returning id`,
        [challenge.id, now().toISOString()],
      );
      if (spent.rowCount !== 1) {
        return { status: "rejected" };
      }
      return { status: "verified", challengeId: challenge.id };
    },

    invalidateAll: async (normalizedEmail) => {
      // Password reset runs this: every row for the address goes, whatever its
      // purpose, so no code mailed before the reset survives the password it
      // was sent to protect.
      await pool.query(`delete from email_challenges where normalized_email = $1`, [
        normalizedEmail,
      ]);
    },
  };

  return { accounts, credentials, challenges };
};
