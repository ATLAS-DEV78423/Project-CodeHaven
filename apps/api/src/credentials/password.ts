import { hash as argon2Hash, verify as argon2Verify } from "@node-rs/argon2";

/**
 * Password hashing, as the account service needs it.
 *
 * The plaintext exists only inside the hasher: `hash` takes it and
 * returns an encoded digest, `verify` takes it and a stored digest and
 * answers whether they match. No method can return the password, and no
 * caller — service, route, adapter, test — may log either argument.
 */
export type PasswordHasher = {
  readonly hash: (password: string) => Promise<string>;
  readonly verify: (password: string, hash: string) => Promise<boolean>;
};

/**
 * OWASP's current Argon2id parameters: 19 MiB of memory, 2 iterations,
 * 1 lane. These are the values the OWASP Password Storage Cheat Sheet
 * recommends for Argon2id and the ones `@node-rs/argon2` uses by
 * default. They are named here so a test can assert the encoded hash
 * carries them, and so a future policy change is one edit in one place.
 */
export const ARGON2_MEMORY_COST_KIB = 19 * 1024;
export const ARGON2_TIME_COST = 2;
export const ARGON2_PARALLELISM = 1;

/**
 * The Argon2id hasher over `@node-rs/argon2`, a maintained napi-rs
 * binding to the Rust `argon2` crate.
 *
 * The parameters are injectable for tests — a test that only checks the
 * round-trip can spend less memory — and the encoded PHC string the
 * binding returns (`$argon2id$v=19$m=...$...`) carries the parameters
 * and the per-password salt, so two hashes of one password never match.
 */
export const createArgon2Hasher = (options?: {
  readonly memoryCost?: number;
  readonly timeCost?: number;
  readonly parallelism?: number;
}): PasswordHasher => {
  const memoryCost = options?.memoryCost ?? ARGON2_MEMORY_COST_KIB;
  const timeCost = options?.timeCost ?? ARGON2_TIME_COST;
  const parallelism = options?.parallelism ?? ARGON2_PARALLELISM;

  return {
    hash: async (password) =>
      // `Algorithm.Argon2id` is the numeric 2; the literal is written
      // out because `Algorithm` is an ambient const enum, which
      // `isolatedModules` forbids importing as a value.
      argon2Hash(password, { algorithm: 2, memoryCost, timeCost, parallelism }),
    verify: async (password, hash) => {
      try {
        // A wrong password answers `false`. A malformed stored digest —
        // a truncated row, a different algorithm, plain garbage — throws
        // inside the binding, and that is `false` too: never a crash,
        // and never a distinguishable reason a caller could report.
        return await argon2Verify(hash, password);
      } catch {
        return false;
      }
    },
  };
};
