import assert from "node:assert/strict";
import test from "node:test";
import { createMemoryChallengePort, type MemoryChallengePort } from "../../src/adapters/memory-credentials.ts";
import {
  generateOtpCode,
  OTP_LENGTH,
  OTP_MAX_ATTEMPTS,
  type OtpPurpose,
  otpCodeHmac,
} from "../../src/credentials/otp.ts";

const KEY = "unit-test-hmac-key";
const OTHER_KEY = "a-different-hmac-key";
const START = new Date("2026-01-01T00:00:00.000Z");

const setup = () => {
  let clock = new Date(START);
  let counter = 0;
  const nextId = (): string => {
    counter += 1;
    return `challenge-${counter}`;
  };
  const port: MemoryChallengePort = createMemoryChallengePort({ nextId });
  return {
    port,
    advance: (ms: number): void => {
      clock = new Date(clock.getTime() + ms);
    },
    issue: (
      normalizedEmail: string,
      purpose: OtpPurpose = "email_verification",
      ttlMs?: number,
    ) =>
      port.issue({
        normalizedEmail,
        purpose,
        now: () => clock,
        hmacKey: KEY,
        ...(ttlMs === undefined ? {} : { ttlMs }),
      }),
    consume: (
      normalizedEmail: string,
      purpose: OtpPurpose,
      code: string,
      maxAttempts?: number,
    ) =>
      port.consume({
        normalizedEmail,
        purpose,
        code,
        now: () => clock,
        hmacKey: KEY,
        ...(maxAttempts === undefined ? {} : { maxAttempts }),
      }),
    consumeWithKey: (
      normalizedEmail: string,
      purpose: OtpPurpose,
      code: string,
      hmacKey: string,
    ) => port.consume({ normalizedEmail, purpose, code, now: () => clock, hmacKey }),
    /** A code that is certainly not the issued one. */
    wrongCodeFor: (code: string): string => (code === "000000" ? "000001" : "000000"),
  };
};

test("issue then consume round-trips", async () => {
  const fx = setup();

  const issued = await fx.issue("alice@example.com");

  assert.match(issued.code, /^\d{6}$/);
  assert.equal(OTP_LENGTH, 6);
  assert.deepEqual(await fx.consume("alice@example.com", "email_verification", issued.code), {
    status: "verified",
    challengeId: issued.challengeId,
  });
});

test("a generated code is six digits", () => {
  for (let i = 0; i < 50; i += 1) {
    assert.match(generateOtpCode(), /^\d{6}$/);
  }
});

test("the stored record holds the keyed hash and not the code", async () => {
  const fx = setup();

  const issued = await fx.issue("alice@example.com");

  const stored = [...fx.port.challenges.values()];
  assert.equal(stored.length, 1);
  assert.equal(stored[0]?.codeHash, otpCodeHmac(issued.code, KEY));
  // The whole store, serialized, must not contain the code: a leaked
  // table alone must not recover a live code.
  const serialized = JSON.stringify(stored);
  assert.equal(serialized.includes(issued.code), false);
});

test("a wrong code is rejected", async () => {
  const fx = setup();
  const issued = await fx.issue("alice@example.com");

  assert.deepEqual(
    await fx.consume("alice@example.com", "email_verification", fx.wrongCodeFor(issued.code)),
    { status: "rejected" },
  );
});

test("an expired code is rejected", async () => {
  const fx = setup();
  const issued = await fx.issue("alice@example.com", "email_verification", 60 * 1000);

  fx.advance(60 * 1000 + 1);

  assert.deepEqual(await fx.consume("alice@example.com", "email_verification", issued.code), {
    status: "rejected",
  });
});

test("a replayed code is rejected", async () => {
  const fx = setup();
  const issued = await fx.issue("alice@example.com");

  assert.equal(
    (await fx.consume("alice@example.com", "email_verification", issued.code)).status,
    "verified",
  );
  assert.deepEqual(await fx.consume("alice@example.com", "email_verification", issued.code), {
    status: "rejected",
  });
});

test("exhausting the attempt limit rejects even the right code", async () => {
  const fx = setup();
  const issued = await fx.issue("alice@example.com");
  const wrong = fx.wrongCodeFor(issued.code);

  for (let attempt = 0; attempt < OTP_MAX_ATTEMPTS; attempt += 1) {
    assert.deepEqual(await fx.consume("alice@example.com", "email_verification", wrong), {
      status: "rejected",
    });
  }

  assert.deepEqual(await fx.consume("alice@example.com", "email_verification", issued.code), {
    status: "rejected",
  });
});

test("two concurrent consumes of one code yield exactly one verified", async () => {
  const fx = setup();
  const issued = await fx.issue("alice@example.com");

  // The atomicity requirement: consume must be one indivisible step, so
  // two simultaneous verifications of one code cannot both succeed.
  const [first, second] = await Promise.all([
    fx.consume("alice@example.com", "email_verification", issued.code),
    fx.consume("alice@example.com", "email_verification", issued.code),
  ]);

  const outcomes = [first, second];
  assert.equal(outcomes.filter((outcome) => outcome.status === "verified").length, 1);
  assert.equal(outcomes.filter((outcome) => outcome.status === "rejected").length, 1);
});

test("issuing a new challenge invalidates the older one", async () => {
  const fx = setup();
  const first = await fx.issue("alice@example.com");
  const second = await fx.issue("alice@example.com");

  assert.deepEqual(await fx.consume("alice@example.com", "email_verification", first.code), {
    status: "rejected",
  });
  assert.equal(
    (await fx.consume("alice@example.com", "email_verification", second.code)).status,
    "verified",
  );
});

test("a code is purpose-bound", async () => {
  const fx = setup();
  const issued = await fx.issue("alice@example.com", "password_reset");

  assert.deepEqual(await fx.consume("alice@example.com", "email_verification", issued.code), {
    status: "rejected",
  });
  assert.equal(
    (await fx.consume("alice@example.com", "password_reset", issued.code)).status,
    "verified",
  );
});

test("a code is bound to its email", async () => {
  const fx = setup();
  const issued = await fx.issue("alice@example.com");

  assert.deepEqual(await fx.consume("bob@example.com", "email_verification", issued.code), {
    status: "rejected",
  });
});

test("the code hash is keyed: a different key does not match", async () => {
  const fx = setup();
  const issued = await fx.issue("alice@example.com");

  assert.notEqual(otpCodeHmac(issued.code, KEY), otpCodeHmac(issued.code, OTHER_KEY));
  assert.deepEqual(
    await fx.consumeWithKey("alice@example.com", "email_verification", issued.code, OTHER_KEY),
    { status: "rejected" },
  );
});
