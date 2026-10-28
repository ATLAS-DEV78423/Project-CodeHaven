import assert from "node:assert/strict";
import { test } from "node:test";
import { MissingConfigurationError, startApi } from "../src/main.ts";

/**
 * The composition root's gate.
 *
 * A server that starts without a database is the vacuous gate this checkpoint
 * exists to stop: every later test would pass against a process that answers
 * `unsupported` for everything it cannot persist. The refusal is therefore
 * asserted on the composition itself, before any store is touched.
 *
 * `MissingConfigurationError` carries the NAME of the variable and never its
 * value — a connection string is a credential, and an error message is not a
 * place to keep one.
 */

test("the server refuses to start without a database", async () => {
  await assert.rejects(startApi({}), (error: unknown) => {
    assert.ok(error instanceof MissingConfigurationError);
    assert.equal(error.variable, "DATABASE_URL");
    assert.match(error.message, /DATABASE_URL/);
    return true;
  });
});

test("the server refuses to fall back to the memory ports", async () => {
  // A memory-port server would answer every later gate while proving nothing.
  await assert.rejects(startApi({ PORT: "0" }), MissingConfigurationError);
});

test("a blank database url is absent, not a database", async () => {
  // `DATABASE_URL=` in a shell profile is the ordinary way this goes wrong.
  await assert.rejects(startApi({ DATABASE_URL: "   " }), MissingConfigurationError);
});

test("a started server answers, and closing it releases the process", {
  skip: !process.env.DATABASE_URL && "DATABASE_URL is not set; no Postgres is available here",
}, async () => {
  const databaseUrl = process.env.DATABASE_URL;
  assert.ok(databaseUrl !== undefined);
  const started = await startApi({ DATABASE_URL: databaseUrl, PORT: "0" });
  try {
    assert.match(started.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    // `/v1/me` is authenticated: a 401 proves the router answered, without
    // needing a seeded account. Anything but an HTTP response fails the test.
    const response = await fetch(`${started.url}/v1/me`);
    assert.equal(response.status, 401);
    const body = (await response.json()) as { readonly code?: string };
    assert.equal(body.code, "unauthorized");
  } finally {
    await started.close();
  }
});

test("the server binds loopback when HOST is unset", {
  skip: !process.env.DATABASE_URL && "DATABASE_URL is not set; no Postgres is available here",
}, async () => {
  // The url is read back from the bound socket, so its host is also the bind
  // host. A url that said loopback over a wildcard bind would be a false claim
  // about who can reach a server that fronts repository source and prompts.
  const databaseUrl = process.env.DATABASE_URL;
  assert.ok(databaseUrl !== undefined);
  const started = await startApi({ DATABASE_URL: databaseUrl, PORT: "0" });
  try {
    assert.equal(new URL(started.url).hostname, "127.0.0.1");
  } finally {
    await started.close();
  }
});

test("a blank realtime secret is absent, not a signing key", {
  skip: !process.env.DATABASE_URL && "DATABASE_URL is not set; no Postgres is available here",
}, async () => {
  // `CODEHAVEN_REALTIME_SECRET=` in a shell profile must not become an HMAC key
  // of `""`, which anyone can reproduce and use to forge a ticket. The ticket
  // route is checked rather than the composition: it answers `unsupported`
  // before authentication when the key is absent, so 501 is the observable
  // difference between "no key" and "an empty key that signs".
  const databaseUrl = process.env.DATABASE_URL;
  assert.ok(databaseUrl !== undefined);
  const started = await startApi({
    DATABASE_URL: databaseUrl,
    PORT: "0",
    CODEHAVEN_REALTIME_SECRET: "",
  });
  try {
    const response = await fetch(`${started.url}/v1/realtime/ticket`, { method: "POST" });
    assert.equal(response.status, 501);
    const body = (await response.json()) as { readonly code?: string };
    assert.equal(body.code, "unsupported");
  } finally {
    await started.close();
  }
});
