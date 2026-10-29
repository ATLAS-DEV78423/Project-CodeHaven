import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createMemoryAccountPort,
  createMemoryChallengePort,
  createMemoryCredentialPort,
} from "../src/adapters/memory-credentials.ts";
import { createRecordingEmailPort } from "../src/credentials/email.ts";
import { IdentityConfigurationRefused, identityPortsOf } from "../src/identity.ts";

/**
 * The identity group's composition gate.
 *
 * The key is the deployment's, never this module's: no default, no per-boot
 * random, no literal. Absent means the auth routes keep answering
 * `unsupported`, which is the honest server. A refusal names the variable and
 * never the value, because the value is the HMAC key.
 */

const KEY_32 = "0123456789abcdef0123456789abcdef";
const KEY_31 = "0123456789abcdef0123456789abcde";

const SHORT_KEY_MESSAGE =
  "the CODEHAVEN_AUTH_HMAC_KEY environment variable must be at least 32 characters";

const stores = () => ({
  accounts: createMemoryAccountPort(),
  credentials: createMemoryCredentialPort(),
  challenges: createMemoryChallengePort(),
});

test("an absent key composes nothing", () => {
  assert.equal(
    identityPortsOf({ env: {}, credentials: stores(), email: createRecordingEmailPort() }),
    undefined,
  );
});

test("a blank key is absent, not a key", () => {
  // `CODEHAVEN_AUTH_HMAC_KEY=` in a shell profile must not become an HMAC key
  // of `""`: every deployment would then hash a 6-digit code under a key
  // everyone knows.
  const refused = identityPortsOf({
    env: { CODEHAVEN_AUTH_HMAC_KEY: "   " },
    credentials: stores(),
    email: createRecordingEmailPort(),
  });
  assert.equal(refused, undefined);
});

test("a short key is refused without echoing it", () => {
  assert.throws(
    () =>
      identityPortsOf({
        env: { CODEHAVEN_AUTH_HMAC_KEY: KEY_31 },
        credentials: stores(),
        email: createRecordingEmailPort(),
      }),
    (error: unknown) => {
      assert.ok(error instanceof IdentityConfigurationRefused);
      assert.equal(error.message, SHORT_KEY_MESSAGE);
      assert.ok(!error.message.includes(KEY_31));
      return true;
    },
  );
});

test("a 32-character key composes the group it was given", () => {
  const credentialStores = stores();
  const email = createRecordingEmailPort();
  const ports = identityPortsOf({
    env: { CODEHAVEN_AUTH_HMAC_KEY: KEY_32 },
    credentials: credentialStores,
    email,
  });
  assert.ok(ports !== undefined);
  // The same instances, not a second set: a group that rebuilt the stores
  // would serve rows through a different map than the seed wrote.
  assert.equal(ports.accounts, credentialStores.accounts);
  assert.equal(ports.credentials, credentialStores.credentials);
  assert.equal(ports.challenges, credentialStores.challenges);
  assert.equal(ports.email, email);
  assert.equal(ports.hmacKey, KEY_32);
});

test("production refuses the recording delivery port", () => {
  // A code issued in production would go into an array and nowhere else.
  assert.throws(
    () =>
      identityPortsOf({
        env: { CODEHAVEN_AUTH_HMAC_KEY: KEY_32, NODE_ENV: "production" },
        credentials: stores(),
        email: createRecordingEmailPort(),
      }),
    (error: unknown) => {
      assert.ok(error instanceof IdentityConfigurationRefused);
      assert.match(error.message, /no email provider is configured/);
      assert.ok(!error.message.includes(KEY_32));
      return true;
    },
  );
});

test("the same wiring composes outside production", () => {
  for (const env of [
    { CODEHAVEN_AUTH_HMAC_KEY: KEY_32 },
    { CODEHAVEN_AUTH_HMAC_KEY: KEY_32, NODE_ENV: "development" },
  ]) {
    const ports = identityPortsOf({
      env,
      credentials: stores(),
      email: createRecordingEmailPort(),
    });
    assert.ok(ports !== undefined);
  }
});
