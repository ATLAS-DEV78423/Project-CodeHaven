import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createMemoryMembershipPort, createMemoryTokenPort } from "../src/adapters/memory.ts";
import {
  createMemoryAccountPort,
  createMemoryChallengePort,
  createMemoryCredentialPort,
} from "../src/adapters/memory-credentials.ts";
import { createRecordingEmailPort } from "../src/credentials/email.ts";
import { identityPortsOf } from "../src/identity.ts";
import {
  assertRoleEnforcesRowLevelSecurity,
  MissingConfigurationError,
  PrivilegedDatabaseRoleError,
  startApi,
} from "../src/main.ts";
import { createApiServer } from "../src/server.ts";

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

test("a server wired with the identity group answers sign-in", async () => {
  // `startApi` refuses without a database, so this builds the server it would
  // build: the subject is the wiring, not the pool. Without `accountPorts` the
  // route answers `501 unsupported`; with the group it parses and refuses the
  // empty body, so a `400` is the observable proof that accounts are composed.
  const memberships = createMemoryMembershipPort();
  const accountPorts = identityPortsOf({
    env: { CODEHAVEN_AUTH_HMAC_KEY: "0123456789abcdef0123456789abcdef" },
    credentials: {
      accounts: createMemoryAccountPort(),
      credentials: createMemoryCredentialPort(),
      challenges: createMemoryChallengePort(),
    },
    email: createRecordingEmailPort(),
  });
  // The group is proven present by `identity-composition.test.ts`; this asserts
  // the server, so a `undefined` here would silently pass a 501.
  assert.ok(accountPorts !== undefined);
  const server = createApiServer({
    ports: {
      devices: createMemoryTokenPort({ memberships: memberships.memberships }),
      memberships,
    },
    accountPorts,
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/v1/auth/sign-in`, {
      method: "POST",
    });
    assert.equal(response.status, 400);
    const body = (await response.json()) as { readonly code?: string };
    assert.equal(body.code, "invalid_request");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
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

test("the composition root wires the snapshot group from the shared ports", async () => {
  const source = await readFile(new URL("../src/main.ts", import.meta.url), "utf8");
  // The route group is optional, so a missing key is a server that answers 501
  // for every snapshot. The assertion is on the wiring, not on a sentence, and
  // it is anchored to the group: bare `sessions:`, `lanes:` and `audit:`
  // patterns also match the lane-event, invitation and workspace groups, so an
  // unanchored match would pass on a server that never wires a snapshot.
  const start = source.indexOf("const server = createApiServer({");
  assert.ok(start !== -1, "the composition root builds the server");
  const call = source.slice(start, source.indexOf("});", start));
  // The group is flat by design: a nested brace would end `[^}]*` early and
  // read as a missing member.
  const group = /snapshotPorts:\s*\{([^}]*)\}/.exec(call);
  assert.ok(group !== null, "the composition root passes a snapshotPorts group");
  const block = group[1] ?? "";
  assert.match(block, /snapshots:\s*ports\.snapshots\b/);
  assert.match(block, /sessions:\s*ports\.collaboration\.sessions\b/);
  assert.match(block, /lanes:\s*ports\.collaboration\.lanes\b/);
  assert.match(block, /memberships:\s*ports\.memberships\b/);
  assert.match(block, /audit:\s*ports\.audit\b/);
});

test("the composition root builds the consumer over the ports the producer writes through", async () => {
  const source = await readFile(new URL("../src/main.ts", import.meta.url), "utf8");
  // The consumer is built outside `createApiServer` so its `activity` is the
  // SAME instance the memory route publishes through. Two instances would drain
  // a queue nobody fills, and every list would be empty for a reason no test of
  // the drain could see — so the assertion is on the identity of the ports, not
  // on the sentence beside them.
  const start = source.indexOf("const notificationService = createNotificationService({");
  assert.ok(start !== -1, "the composition root builds the notification consumer");
  const call = source.slice(start, source.indexOf("});", start));
  assert.match(call, /notifications:\s*ports\.notifications\b/);
  assert.match(call, /activity:\s*ports\.activity\b/);
  assert.match(call, /memberships:\s*ports\.memberships\b/);

  const serverStart = source.indexOf("const server = createApiServer({");
  assert.ok(serverStart !== -1, "the composition root builds the server");
  const serverCall = source.slice(serverStart, source.indexOf("});", serverStart));
  const group = /notificationPorts:\s*\{([^}]*)\}/.exec(serverCall);
  assert.ok(group !== null, "the composition root passes a notificationPorts group");
  const block = group[1] ?? "";
  assert.match(block, /service:\s*notificationService\b/);
  assert.match(block, /audit:\s*ports\.audit\b/);
});

test("a production role that ignores row-level security refuses to boot", async () => {
  // RLS is the entire tenancy model, and every route reuses one pool: a
  // superuser or BYPASSRLS role makes every "the policy rejected this" test pass
  // while enforcing nothing. The guard is asserted against a stand-in for the
  // catalog read so the property — refuse — holds without a live database.
  const refuse = (superuser: boolean, bypassrls: boolean) =>
    assertRoleEnforcesRowLevelSecurity(async () => ({ rows: [{ superuser, bypassrls }] }));

  await assert.rejects(refuse(true, false), PrivilegedDatabaseRoleError);
  await assert.rejects(refuse(false, true), PrivilegedDatabaseRoleError);
  await assert.rejects(refuse(true, true), PrivilegedDatabaseRoleError);
});

test("a role that cannot see itself in the catalog is refused, not read as safe", async () => {
  // Zero rows is the accidental-green path: a query that returned nothing would
  // `rows[0] === undefined`, and a guard that only checks truthy flags would let
  // an unknown role boot. It must fail closed.
  await assert.rejects(
    assertRoleEnforcesRowLevelSecurity(async () => ({ rows: [] })),
    PrivilegedDatabaseRoleError,
  );
});

test("a non-superuser role with no bypass passes the guard", async () => {
  // CI provisions exactly this role (`nosuperuser nobypassrls`); the guard must
  // accept it, or the fix would break the suite it is meant to protect.
  await assertRoleEnforcesRowLevelSecurity(async () => ({
    rows: [{ superuser: false, bypassrls: false }],
  }));
});

test("the refusal names the property, not the role", async () => {
  await assert.rejects(
    assertRoleEnforcesRowLevelSecurity(async () => ({ rows: [{ superuser: true, bypassrls: false }] })),
    (error: unknown) => {
      assert.ok(error instanceof PrivilegedDatabaseRoleError);
      assert.match(error.message, /bypasses row-level security/);
      return true;
    },
  );
});
