import assert from "node:assert/strict";
import test from "node:test";
import {
  ARGON2_MEMORY_COST_KIB,
  ARGON2_PARALLELISM,
  ARGON2_TIME_COST,
  createArgon2Hasher,
} from "../../src/credentials/password.ts";

// The native `@node-rs/argon2` binding loads on this machine, so these
// run against the real Argon2id implementation — the point of the
// adapter is that it is the maintained implementation, not a stub.
const hasher = createArgon2Hasher();

test("a real Argon2id hash round-trips", async () => {
  const hash = await hasher.hash("correct horse battery staple");

  assert.equal(await hasher.verify("correct horse battery staple", hash), true);
});

test("a wrong password is false, never a throw", async () => {
  const hash = await hasher.hash("correct horse battery staple");

  assert.equal(await hasher.verify("wrong password entirely", hash), false);
});

test("a malformed stored hash is false, not a throw", async () => {
  // The binding throws on anything it cannot decode; the adapter must
  // answer `false` so a corrupted row is indistinguishable from a
  // wrong password instead of crashing the request.
  assert.equal(await hasher.verify("pw", "not-a-hash"), false);
  assert.equal(await hasher.verify("pw", ""), false);
  assert.equal(await hasher.verify("pw", "$argon2id$v=19$m=19456,t=2,p=1$garbage"), false);
});

test("two hashes of the same password differ (per-password salt)", async () => {
  const first = await hasher.hash("same password twice");
  const second = await hasher.hash("same password twice");

  assert.notEqual(first, second);
  assert.equal(await hasher.verify("same password twice", first), true);
  assert.equal(await hasher.verify("same password twice", second), true);
});

test("the encoded hash carries the configured OWASP parameters", async () => {
  const hash = await hasher.hash("parameters check");

  assert.match(hash, /^\$argon2id\$v=19\$/);
  assert.ok(
    hash.includes(`m=${ARGON2_MEMORY_COST_KIB},t=${ARGON2_TIME_COST},p=${ARGON2_PARALLELISM}`),
  );
  assert.equal(ARGON2_MEMORY_COST_KIB, 19 * 1024);
  assert.equal(ARGON2_TIME_COST, 2);
  assert.equal(ARGON2_PARALLELISM, 1);
});

test("the constructor options override the parameters", async () => {
  const cheap = createArgon2Hasher({ memoryCost: 8 * 1024, timeCost: 1, parallelism: 1 });

  const hash = await cheap.hash("cheap parameters");

  assert.match(hash, /m=8192,t=1,p=1/);
  assert.equal(await cheap.verify("cheap parameters", hash), true);
});
