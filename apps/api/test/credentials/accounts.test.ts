import assert from "node:assert/strict";
import test from "node:test";
import type { UserId } from "@codehaven/contracts";
import {
  createMemoryAccountPort,
  createMemoryChallengePort,
  createMemoryCredentialPort,
} from "../../src/adapters/memory-credentials.ts";
import {
  type AccountService,
  createAccountService,
  SIGN_IN_DELAY_MAX_MS,
  SIGN_IN_LOCK_DURATION_MS,
} from "../../src/credentials/accounts.ts";
import { createRecordingEmailPort, normalizeEmail } from "../../src/credentials/email.ts";
import { createArgon2Hasher } from "../../src/credentials/password.ts";
import { createRateLimiter, type RateLimiter } from "../../src/ratelimit.ts";

const HMAC_KEY = "unit-test-otp-hmac-key";
const START = new Date("2026-01-01T00:00:00.000Z");
const PASSWORD = "correct horse battery";
const NEW_PASSWORD = "a brand new password";
const WRONG_PASSWORD = "definitely the wrong one";

const setup = (options?: { readonly rateLimiter?: RateLimiter }) => {
  let clock = new Date(START);
  let counter = 0;
  const nextId = (): string => {
    counter += 1;
    return `challenge-${counter}`;
  };
  const nextUserId = (): UserId => {
    counter += 1;
    return `user-${counter}` as UserId;
  };
  const accounts = createMemoryAccountPort();
  const credentials = createMemoryCredentialPort();
  const challenges = createMemoryChallengePort({ nextId });
  const mail = createRecordingEmailPort();
  const sleeps: number[] = [];
  const service: AccountService = createAccountService({
    accounts,
    credentials,
    challenges,
    passwords: createArgon2Hasher(),
    email: mail,
    now: () => clock,
    hmacKey: HMAC_KEY,
    nextUserId,
    ...(options?.rateLimiter === undefined ? {} : { rateLimiter: options.rateLimiter }),
    // The progressive delay is observed, not slept: the test asserts
    // the requested durations instead of waiting them out.
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return {
    service,
    accounts,
    credentials,
    challenges,
    mail,
    sleeps,
    advance: (ms: number): void => {
      clock = new Date(clock.getTime() + ms);
    },
    /** The code the delivery port carried, read the way a user would. */
    codeFromMail: (index: number): string => {
      const message = mail.sent[index];
      assert.ok(message !== undefined);
      const match = /code is (\d{6})/.exec(message.body);
      const code = match?.[1];
      assert.ok(code !== undefined);
      return code;
    },
    /** Every stored record, serialized — the private-word discipline surface. */
    storedJson: (): string =>
      JSON.stringify([
        ...accounts.accounts.values(),
        ...credentials.credentials.values(),
        ...challenges.challenges.values(),
      ]),
  };
};

/** Registers and verifies an account, returning its user id. */
const registerVerified = async (
  fx: ReturnType<typeof setup>,
  email: string,
): Promise<{ readonly userId: UserId; readonly code: string }> => {
  const registered = await fx.service.register({ email, password: PASSWORD });
  assert.ok(registered.status === "ok");
  const verified = await fx.service.verifyEmail({
    email,
    code: registered.verification.code,
  });
  assert.ok(verified.status === "ok");
  return { userId: registered.account.userId, code: registered.verification.code };
};

test("register creates an unverified account and issues a verification challenge", async () => {
  const fx = setup();

  const result = await fx.service.register({
    email: "Alice@Example.com",
    password: PASSWORD,
    displayName: "Alice",
  });

  assert.ok(result.status === "ok");
  assert.equal(result.account.normalizedEmail, "alice@example.com");
  assert.equal(result.account.displayName, "Alice");
  assert.equal(result.account.emailVerifiedAt, undefined);
  assert.equal(result.account.createdAt, START.toISOString());

  // One challenge, purpose-bound, holding only the keyed hash.
  const stored = [...fx.challenges.challenges.values()];
  assert.equal(stored.length, 1);
  assert.equal(stored[0]?.purpose, "email_verification");
  assert.equal(stored[0]?.userId, result.account.userId);

  // One email, to the normalized address, carrying the code.
  assert.equal(fx.mail.sent.length, 1);
  assert.equal(fx.mail.sent[0]?.to, "alice@example.com");
  assert.match(fx.mail.sent[0]?.subject ?? "", /verify/i);
  assert.match(fx.mail.sent[0]?.body ?? "", new RegExp(result.verification.code));

  // The code and the password exist in the delivery channel and in no
  // stored record.
  const serialized = fx.storedJson();
  assert.equal(serialized.includes(result.verification.code), false);
  assert.equal(serialized.includes(PASSWORD), false);
});

test("registering the same normalized email twice is email-taken, case-insensitively", async () => {
  const fx = setup();

  const first = await fx.service.register({ email: "Alice@Example.com", password: PASSWORD });
  assert.ok(first.status === "ok");

  const second = await fx.service.register({ email: "alice@example.com", password: PASSWORD });
  assert.deepEqual(second, { status: "rejected", code: "email-taken" });

  assert.equal(fx.accounts.accounts.size, 1);
  const found = await fx.accounts.findByNormalizedEmail("alice@example.com");
  assert.equal(found?.userId, first.account.userId);
});

test("register refuses a weak password and a malformed email", async () => {
  const fx = setup();

  const short = await fx.service.register({ email: "bob@example.com", password: "short" });
  assert.deepEqual(short, { status: "rejected", code: "weak-password" });

  const common = await fx.service.register({
    email: "bob@example.com",
    password: "passwordpassword",
  });
  assert.deepEqual(common, { status: "rejected", code: "weak-password" });

  const malformed = await fx.service.register({ email: "not-an-email", password: PASSWORD });
  assert.deepEqual(malformed, { status: "rejected", code: "invalid-email" });

  assert.equal(fx.accounts.accounts.size, 0);
});

test("verify-email marks the account verified and spends the challenge", async () => {
  const fx = setup();
  const registered = await fx.service.register({ email: "Carol@Example.com", password: PASSWORD });
  assert.ok(registered.status === "ok");

  // A mixed-case lookup finds the account: one normalization function.
  const verified = await fx.service.verifyEmail({
    email: "Carol@Example.com",
    code: registered.verification.code,
  });

  assert.ok(verified.status === "ok");
  assert.notEqual(verified.account.emailVerifiedAt, undefined);

  // The challenge is spent: a replay is the single generic rejection.
  const replay = await fx.service.verifyEmail({
    email: "carol@example.com",
    code: registered.verification.code,
  });
  assert.deepEqual(replay, { status: "rejected" });
});

test("verify-email with a wrong code is the single rejected outcome", async () => {
  const fx = setup();
  const registered = await fx.service.register({ email: "carol@example.com", password: PASSWORD });
  assert.ok(registered.status === "ok");
  const wrong = registered.verification.code === "000000" ? "000001" : "000000";

  assert.deepEqual(await fx.service.verifyEmail({ email: "carol@example.com", code: wrong }), {
    status: "rejected",
  });
  assert.equal(
    (await fx.accounts.findByNormalizedEmail("carol@example.com"))?.emailVerifiedAt,
    undefined,
  );
});

test("sign-in with the correct password after verification is ok", async () => {
  const fx = setup();
  await registerVerified(fx, "dave@example.com");

  const result = await fx.service.signIn({ email: "dave@example.com", password: PASSWORD });

  assert.ok(result.status === "ok");
  assert.equal(result.account.normalizedEmail, "dave@example.com");
});

test("sign-in before verification is invalid-credentials", async () => {
  const fx = setup();
  await fx.service.register({ email: "erin@example.com", password: PASSWORD });

  const result = await fx.service.signIn({ email: "erin@example.com", password: PASSWORD });

  assert.deepEqual(result, { status: "rejected", code: "invalid-credentials" });
});

test("an unknown email and a wrong password share one invalid-credentials", async () => {
  const fx = setup();
  await registerVerified(fx, "frank@example.com");

  const unknown = await fx.service.signIn({ email: "nobody@example.com", password: PASSWORD });
  const wrong = await fx.service.signIn({ email: "frank@example.com", password: WRONG_PASSWORD });

  assert.deepEqual(unknown, { status: "rejected", code: "invalid-credentials" });
  assert.deepEqual(unknown, wrong);
});

test("repeated failures lock the account, and a locked account is still invalid-credentials", async () => {
  const fx = setup();
  const { userId } = await registerVerified(fx, "grace@example.com");

  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.deepEqual(
      await fx.service.signIn({ email: "grace@example.com", password: WRONG_PASSWORD }),
      { status: "rejected", code: "invalid-credentials" },
    );
  }

  // Even the right password is refused while the lock holds.
  assert.deepEqual(await fx.service.signIn({ email: "grace@example.com", password: PASSWORD }), {
    status: "rejected",
    code: "invalid-credentials",
  });

  const credential = await fx.credentials.findCredential(userId);
  assert.ok(credential !== undefined);
  assert.notEqual(credential.lockedUntil, undefined);
  assert.equal(credential.failedAttempts, 5);
});

test("a correct sign-in after the lock expires clears the counter and the lock", async () => {
  const fx = setup();
  const { userId } = await registerVerified(fx, "ivan@example.com");

  for (let attempt = 0; attempt < 5; attempt += 1) {
    await fx.service.signIn({ email: "ivan@example.com", password: WRONG_PASSWORD });
  }
  const locked = await fx.credentials.findCredential(userId);
  assert.ok(locked !== undefined);
  assert.notEqual(locked.lockedUntil, undefined);

  // Wait the lock out, then sign in correctly.
  fx.advance(SIGN_IN_LOCK_DURATION_MS + 1);
  const signedIn = await fx.service.signIn({ email: "ivan@example.com", password: PASSWORD });
  assert.equal(signedIn.status, "ok");
  assert.equal(signedIn.status === "ok" ? signedIn.account.userId : undefined, userId);

  // The counter is back to zero and the lock is gone, so one more typo cannot
  // immediately re-lock an account that just proved it knows the password.
  const cleared = await fx.credentials.findCredential(userId);
  assert.ok(cleared !== undefined);
  assert.equal(cleared.failedAttempts, 0);
  assert.equal(cleared.lockedUntil, undefined);

  assert.deepEqual(
    await fx.service.signIn({ email: "ivan@example.com", password: WRONG_PASSWORD }),
    {
      status: "rejected",
      code: "invalid-credentials",
    },
  );
  const afterOneFailure = await fx.credentials.findCredential(userId);
  assert.equal(afterOneFailure?.failedAttempts, 1);
  assert.equal(afterOneFailure?.lockedUntil, undefined);
});

test("the progressive delay is bounded and grows with failures", async () => {
  const fx = setup();
  await registerVerified(fx, "heidi@example.com");

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await fx.service.signIn({ email: "heidi@example.com", password: WRONG_PASSWORD });
  }

  // The injected sleep recorded the delays instead of sleeping: the
  // first failure waits one step, the second two, the third three.
  assert.deepEqual(fx.sleeps, [250, 500, 750]);
  assert.ok(fx.sleeps.every((ms) => ms > 0 && ms <= SIGN_IN_DELAY_MAX_MS));
});

test("a flood against a known email cannot throttle the owner's own sign-in", async () => {
  // The self-lockout fix: the budget is `(email, address)`, not email alone. A
  // flood burns only the flood's own bucket; the account owner, arriving from a
  // different address, still signs in. Keyed on email alone, the owner's
  // request would land in the exhausted bucket and be rejected — this test fails
  // pre-fix and passes post-fix.
  const limiter = createRateLimiter({ windowMs: 15 * 60 * 1000, limit: 2, now: () => 0 });
  const fx = setup({ rateLimiter: limiter });
  await registerVerified(fx, "owner@example.com");

  for (let attempt = 0; attempt < 3; attempt += 1) {
    assert.deepEqual(
      await fx.service.signIn({
        email: "owner@example.com",
        password: WRONG_PASSWORD,
        address: "9.9.9.9",
      }),
      { status: "rejected", code: "invalid-credentials" },
    );
  }

  const signedIn = await fx.service.signIn({
    email: "owner@example.com",
    password: PASSWORD,
    address: "1.1.1.1",
  });
  assert.ok(signedIn.status === "ok");
});

test("password reset consumes the challenge and changes the hash", async () => {
  const fx = setup();
  const { userId } = await registerVerified(fx, "ivan@example.com");
  const oldHash = (await fx.credentials.findCredential(userId))?.passwordHash;
  assert.ok(oldHash !== undefined);

  const request = await fx.service.requestPasswordReset({ email: "ivan@example.com" });
  assert.deepEqual(request, { status: "ok" });
  const code = fx.codeFromMail(1);

  // A wrong code is rejected; the hash is untouched.
  const wrong = code === "000000" ? "000001" : "000000";
  assert.deepEqual(
    await fx.service.resetPassword({
      email: "ivan@example.com",
      code: wrong,
      newPassword: NEW_PASSWORD,
    }),
    { status: "rejected", code: "invalid-credentials" },
  );
  assert.equal((await fx.credentials.findCredential(userId))?.passwordHash, oldHash);

  const reset = await fx.service.resetPassword({
    email: "ivan@example.com",
    code,
    newPassword: NEW_PASSWORD,
  });
  assert.deepEqual(reset, { status: "ok" });

  const newHash = (await fx.credentials.findCredential(userId))?.passwordHash;
  assert.notEqual(newHash, oldHash);

  // The challenge is spent, the old password is dead, the new one works.
  assert.deepEqual(
    await fx.service.resetPassword({ email: "ivan@example.com", code, newPassword: NEW_PASSWORD }),
    { status: "rejected", code: "invalid-credentials" },
  );
  assert.deepEqual(await fx.service.signIn({ email: "ivan@example.com", password: PASSWORD }), {
    status: "rejected",
    code: "invalid-credentials",
  });
  assert.ok(
    (await fx.service.signIn({ email: "ivan@example.com", password: NEW_PASSWORD })).status ===
      "ok",
  );
});

test("password reset for an unknown email is ok, and the route must collapse it", async () => {
  const fx = setup();

  // The service cannot consume a challenge that was never issued, and
  // answering anything but `ok` would disclose that the email has no
  // account — the HTTP layer collapses this into the generic envelope.
  const result = await fx.service.resetPassword({
    email: "ghost@example.com",
    code: "123456",
    newPassword: NEW_PASSWORD,
  });

  assert.deepEqual(result, { status: "ok" });
  assert.equal(fx.mail.sent.length, 0);
});

test("the recording email port receives the messages and no stored record holds a code", async () => {
  const fx = setup();
  await registerVerified(fx, "judy@example.com");
  await fx.service.requestPasswordReset({ email: "judy@example.com" });

  assert.equal(fx.mail.sent.length, 2);
  assert.deepEqual(
    fx.mail.sent.map((message) => message.to),
    ["judy@example.com", "judy@example.com"],
  );
  assert.match(fx.mail.sent[1]?.subject ?? "", /reset/i);

  // Both codes live in the delivery channel and in nothing else: no
  // stored record, and no log or audit record this service writes,
  // contains either one.
  const verificationCode = fx.codeFromMail(0);
  const resetCode = fx.codeFromMail(1);
  const serialized = fx.storedJson();
  for (const code of [verificationCode, resetCode]) {
    assert.equal(serialized.includes(code), false);
  }
  assert.equal(serialized.includes(PASSWORD), false);
});

test("normalizeEmail is the one normalization, used on every path", async () => {
  assert.equal(normalizeEmail("  Alice@Example.COM "), "alice@example.com");

  const fx = setup();
  await registerVerified(fx, "  Alice@Example.COM ");

  // A lowercase lookup finds the mixed-case registration...
  const found = await fx.accounts.findByNormalizedEmail("alice@example.com");
  assert.ok(found !== undefined);
  // ...and a differently-cased sign-in still resolves to the same account.
  const signedIn = await fx.service.signIn({ email: "ALICE@EXAMPLE.COM", password: PASSWORD });
  assert.ok(signedIn.status === "ok");
  assert.equal(signedIn.account.userId, found.userId);
});
