import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { after, before, type TestContext, test } from "node:test";
import { Pool } from "pg";
import { applyMigrations } from "../../../../packages/db/src/index.ts";
import { createPostgresPorts, type PostgresPorts } from "../../src/adapters/postgres.ts";
import { createRecordingEmailPort, type RecordingEmailPort } from "../../src/credentials/email.ts";
import { createApiServer } from "../../src/server.ts";

/**
 * The whole account flow against a real Postgres: register, read the code the
 * delivery port carried, verify, sign in, refresh, sign out.
 *
 * `auth-routes.test.ts` proves the same routes over memory ports, which proves
 * the rules and proves nothing about the statements. The credential stores are
 * four separate adapters — accounts, credentials, challenges, devices — and the
 * flow below is the only path that exercises all four in the order a person
 * does. A mismatch between what the service writes and what the adapter reads
 * (a column name, a `null` versus an absent field, a timestamp parsed as local
 * time) passes the memory suite and fails here, which is the whole point.
 *
 * Every test skips unless `DATABASE_URL` is set. The suite has been run against
 * PostgreSQL 16 with a `nosuperuser`, `nobypassrls` role.
 *
 * The delivery port is the recorder, deliberately: the code has to be read to
 * be presented, and this file is about the stores, not about a provider. It is
 * the same array `apps/api` builds in `main.ts` today.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = !DATABASE_URL && "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../../packages/db/migrations");

/** Long enough for `identityPortsOf`; the value itself is never asserted on. */
const HMAC_KEY = "postgres-identity-live-hmac-key-0123456789";

/** The peer key the federated route compares against (ADR-0010). */
const FEDERATION_KEY = "postgres-identity-live-federation-key-0123456789";

const PASSWORD = "a perfectly ordinary passphrase";

let pool: Pool | undefined;
let schema: string | undefined;

const db = (): Pool => {
  if (pool === undefined) {
    throw new Error("the DATABASE_URL-gated setup did not run");
  }
  return pool;
};

const admin = (): Pool => {
  if (DATABASE_URL === undefined) {
    throw new Error("DATABASE_URL is not set");
  }
  return new Pool({ connectionString: DATABASE_URL });
};

const ports = (): PostgresPorts => createPostgresPorts({ pool: db() });

type JsonResponse = { readonly status: number; readonly body: unknown };

/** The one session shape a client parses at every stage of the flow. */
type SessionBody = {
  readonly deviceId: string;
  readonly userId: string;
  readonly workspaceId: string | null;
  readonly role: string | null;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly accessExpiresAt: string;
  readonly refreshExpiresAt: string;
};

const postJson = async (url: string, body?: unknown, token?: string): Promise<JsonResponse> => {
  const headers: Record<string, string> = {};
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers["content-type"] = "application/json";
  }
  const response = await fetch(url, {
    method: "POST",
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
};

const getJson = async (url: string, token: string): Promise<JsonResponse> => {
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  return { status: response.status, body: await response.json() };
};

const asSession = (body: unknown): SessionBody => {
  assert.ok(typeof body === "object" && body !== null);
  return body as SessionBody;
};

/** The code the delivery port carried, read the way a person reads their inbox. */
const codeFromMail = (mail: RecordingEmailPort, index: number): string => {
  const message = mail.sent[index];
  assert.ok(message !== undefined, `no mail was recorded at ${index}`);
  const match = /code is (\d{6})/.exec(message.body);
  const code = match?.[1];
  assert.ok(code !== undefined, `the mail at ${index} carried no six-digit code`);
  return code;
};

type Api = {
  readonly baseUrl: string;
  readonly mail: RecordingEmailPort;
};

const startApi = async (t: TestContext): Promise<Api> => {
  const store = ports();
  const mail = createRecordingEmailPort();

  const server = createApiServer({
    ports: { devices: store.devices, memberships: store.memberships },
    // The workspace group, so the roster and role routes run against the real
    // membership and device tables rather than a memory fake.
    workspacePorts: {
      workspaces: store.workspaces,
      membershipWrites: store.membershipWrites,
      audit: store.audit,
      repositoryLinks: store.repositoryLinks,
    },
    accountPorts: {
      accounts: store.accounts,
      credentials: store.credentials,
      challenges: store.challenges,
      email: mail,
      hmacKey: HMAC_KEY,
    },
    // On, so the federated route is reachable: absent it answers `unsupported`,
    // which is the server's rule for a key nobody configured.
    federationKey: FEDERATION_KEY,
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");

  // The listener is per-test; closing it here keeps a failing assertion from
  // leaving the runner waiting on an open socket.
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  return { baseUrl: `http://127.0.0.1:${address.port}`, mail };
};

/** A fresh address per test: registration is rate limited per address. */
const addressFor = (): string => `live-${randomUUID()}@example.test`;

before(async () => {
  if (DATABASE_URL === undefined) {
    return;
  }
  // A uniquely named schema per run, dropped afterwards: nothing outlives the
  // test, and two runs at once do not see each other's accounts.
  schema = `api_identity_${randomUUID().replaceAll("-", "")}`;
  const bootstrap = admin();
  await bootstrap.query(`create schema ${schema}`);
  await bootstrap.end();

  pool = new Pool({ connectionString: DATABASE_URL, options: `-c search_path=${schema}` });
  await applyMigrations({
    migrationsDir: MIGRATIONS_DIR,
    execute: async (sql) => {
      await db().query(sql);
    },
    readApplied: async () => {
      const result = await db().query<{ version: string }>(
        "select version from schema_migrations order by version",
      );
      return result.rows.map((row) => row.version);
    },
  });
});

after(async () => {
  if (pool !== undefined) {
    await pool.end();
    pool = undefined;
  }
  if (schema !== undefined && DATABASE_URL !== undefined) {
    const teardown = admin();
    await teardown.query(`drop schema if exists ${schema} cascade`);
    await teardown.end();
    schema = undefined;
  }
});

test("registration, verification, sign-in, refresh and sign-out run on Postgres", {
  skip: SKIP_REASON,
}, async (t) => {
  const api = await startApi(t);
  const email = addressFor();

  // 1. Register. The response says nothing about the account, by design.
  const registered = await postJson(`${api.baseUrl}/v1/auth/register`, {
    email,
    password: PASSWORD,
  });
  assert.equal(registered.status, 201);
  assert.deepEqual(registered.body, { registered: true });

  // The account exists and is unverified: the mail carries the proof.
  assert.equal(api.mail.sent.length, 1);
  const message = api.mail.sent[0];
  assert.ok(message !== undefined);
  assert.equal(message.to, email);
  const code = codeFromMail(api.mail, 0);

  // 2. Signing in before verifying is refused, and says nothing more.
  const early = await postJson(`${api.baseUrl}/v1/auth/sign-in`, { email, password: PASSWORD });
  assert.equal(early.status, 401);

  // 3. Verify. This is the only path that mints a session for a new account.
  const verified = await postJson(`${api.baseUrl}/v1/auth/email/verify`, { email, code });
  assert.equal(verified.status, 200);
  const session = asSession(verified.body);
  assert.equal(session.workspaceId, null);
  assert.equal(session.role, null);
  assert.ok(session.accessToken.length > 0);
  assert.ok(session.refreshToken.length > 0);
  assert.ok(Date.parse(session.accessExpiresAt) > Date.now());

  // 4. The access token authenticates a real route against the real store.
  const me = await getJson(`${api.baseUrl}/v1/me`, session.accessToken);
  assert.equal(me.status, 200);
  const meBody = me.body as { userId?: unknown; workspaceId?: unknown };
  assert.equal(meBody.userId, session.userId);
  assert.equal(meBody.workspaceId, null);

  // 5. The same code is spent: a second presentation is refused.
  const replayed = await postJson(`${api.baseUrl}/v1/auth/email/verify`, { email, code });
  assert.equal(replayed.status, 401);

  // 6. Sign-in now works, and mints a second, different device.
  const signedIn = await postJson(`${api.baseUrl}/v1/auth/sign-in`, { email, password: PASSWORD });
  assert.equal(signedIn.status, 200);
  const second = asSession(signedIn.body);
  assert.equal(second.userId, session.userId);
  assert.notEqual(second.deviceId, session.deviceId);
  assert.notEqual(second.refreshToken, session.refreshToken);

  // 7. Refresh rotates the pair: the new token works, the old one does not.
  const refreshed = await postJson(`${api.baseUrl}/v1/auth/refresh`, {
    refreshToken: second.refreshToken,
  });
  assert.equal(refreshed.status, 200);
  const third = asSession(refreshed.body);
  assert.equal(third.userId, second.userId);
  assert.notEqual(third.refreshToken, second.refreshToken);

  const stale = await postJson(`${api.baseUrl}/v1/auth/refresh`, {
    refreshToken: second.refreshToken,
  });
  assert.equal(stale.status, 401);

  // 8. Sign-out revokes the device, and the access token stops working.
  const signedOut = await postJson(`${api.baseUrl}/v1/auth/sign-out`, {}, third.accessToken);
  assert.equal(signedOut.status, 200);
  assert.deepEqual(signedOut.body, { signedOut: true });

  const afterSignOut = await getJson(`${api.baseUrl}/v1/me`, third.accessToken);
  assert.equal(afterSignOut.status, 401);
});

test("a second registration for the same address answers the same and mails nothing new", {
  skip: SKIP_REASON,
}, async (t) => {
  const api = await startApi(t);
  const email = addressFor();

  const first = await postJson(`${api.baseUrl}/v1/auth/register`, { email, password: PASSWORD });
  assert.equal(first.status, 201);
  const mailed = api.mail.sent.length;

  // The same envelope, deliberately: a different one would tell anyone which
  // addresses have accounts.
  const second = await postJson(`${api.baseUrl}/v1/auth/register`, { email, password: PASSWORD });
  assert.equal(second.status, 201);
  assert.deepEqual(second.body, { registered: true });

  // A second mail would be a mail bomb aimed by a stranger, and would also
  // hand the attacker a fresh code for an account they do not own.
  assert.equal(api.mail.sent.length, mailed);
});

test("a re-sent verification code supersedes the first", { skip: SKIP_REASON }, async (t) => {
  const api = await startApi(t);
  const email = addressFor();

  const registered = await postJson(`${api.baseUrl}/v1/auth/register`, {
    email,
    password: PASSWORD,
  });
  assert.equal(registered.status, 201);
  const firstCode = codeFromMail(api.mail, 0);

  const resent = await postJson(`${api.baseUrl}/v1/auth/otp/request`, {
    email,
    purpose: "email_verification",
  });
  assert.equal(resent.status, 200);
  assert.deepEqual(resent.body, { requested: true });
  assert.equal(api.mail.sent.length, 2);
  const secondCode = codeFromMail(api.mail, 1);

  // A re-issue replaces the challenge; the old code is no longer the answer.
  if (firstCode !== secondCode) {
    const stale = await postJson(`${api.baseUrl}/v1/auth/email/verify`, { email, code: firstCode });
    assert.equal(stale.status, 401);
  }
  const verified = await postJson(`${api.baseUrl}/v1/auth/email/verify`, {
    email,
    code: secondCode,
  });
  assert.equal(verified.status, 200);
  assert.equal(asSession(verified.body).workspaceId, null);
});

test("a re-sent code for an address with no account mails nothing", {
  skip: SKIP_REASON,
}, async (t) => {
  const api = await startApi(t);

  const resent = await postJson(`${api.baseUrl}/v1/auth/otp/request`, {
    email: addressFor(),
    purpose: "email_verification",
  });
  // The same `requested: true` an existing address gets: the route is not an
  // account-existence oracle. The difference is invisible from outside.
  assert.equal(resent.status, 200);
  assert.deepEqual(resent.body, { requested: true });
  assert.equal(api.mail.sent.length, 0);
});

test("a federated sign-in creates a verified account with no credential", {
  skip: SKIP_REASON,
}, async (t) => {
  const api = await startApi(t);
  const email = addressFor();

  const federated = await postJson(
    `${api.baseUrl}/v1/auth/federated`,
    { email, provider: "github" },
    FEDERATION_KEY,
  );
  assert.equal(federated.status, 200);
  const session = asSession(federated.body);
  assert.equal(session.workspaceId, null);
  assert.equal(session.role, null);

  // The session is a real one against the real store, not just a body that
  // parses: `/v1/me` reads the device and the user from Postgres.
  const me = await getJson(`${api.baseUrl}/v1/me`, session.accessToken);
  assert.equal(me.status, 200);
  assert.equal((me.body as { userId?: unknown }).userId, session.userId);

  // The two facts the route is responsible for, read from the tables rather
  // than from the response: the address is verified, and there is no password.
  const users = await db().query<{ email_verified_at: Date | null }>(
    "select email_verified_at from users where id = $1",
    [session.userId],
  );
  assert.equal(users.rowCount, 1);
  assert.notEqual(users.rows[0]?.email_verified_at ?? null, null);

  const credentials = await db().query<{ count: string }>(
    "select count(*)::text as count from account_credentials where user_id = $1",
    [session.userId],
  );
  assert.equal(credentials.rows[0]?.count, "0");

  // No code was issued and nothing was mailed: the provider's confirmation is
  // the proof a six-digit code would otherwise have carried.
  assert.equal(api.mail.sent.length, 0);

  // A second visit is the same account on a second device.
  const again = await postJson(
    `${api.baseUrl}/v1/auth/federated`,
    { email, provider: "github" },
    FEDERATION_KEY,
  );
  assert.equal(again.status, 200);
  const second = asSession(again.body);
  assert.equal(second.userId, session.userId);
  assert.notEqual(second.deviceId, session.deviceId);
});

test("a federated sign-in for an address that holds a password is refused", {
  skip: SKIP_REASON,
}, async (t) => {
  const api = await startApi(t);
  const email = addressFor();

  // An ordinary registration, verified with the code — the account a person
  // owns, with a password only they know.
  const registered = await postJson(`${api.baseUrl}/v1/auth/register`, {
    email,
    password: PASSWORD,
  });
  assert.equal(registered.status, 201);
  const verified = await postJson(`${api.baseUrl}/v1/auth/email/verify`, {
    email,
    code: codeFromMail(api.mail, 0),
  });
  assert.equal(verified.status, 200);
  const owner = asSession(verified.body);

  // The assertion is genuine and still refused: this is the account-takeover
  // guard. Minting a session here would hand the caller an account somebody
  // else holds a password for.
  const refused = await postJson(
    `${api.baseUrl}/v1/auth/federated`,
    { email, provider: "github" },
    FEDERATION_KEY,
  );
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.body, {
    code: "conflict",
    message: "this address already has a password; sign in with it",
  });

  // Nothing changed: one account, one credential, and the password still works.
  const count = await db().query<{ count: string }>(
    "select count(*)::text as count from account_credentials where user_id = $1",
    [owner.userId],
  );
  assert.equal(count.rows[0]?.count, "1");
  const signedIn = await postJson(`${api.baseUrl}/v1/auth/sign-in`, { email, password: PASSWORD });
  assert.equal(signedIn.status, 200);
  assert.equal(asSession(signedIn.body).userId, owner.userId);
});

test("the federated route is closed without the key", { skip: SKIP_REASON }, async (t) => {
  const api = await startApi(t);
  const body = { email: addressFor(), provider: "github" };

  const absent = await postJson(`${api.baseUrl}/v1/auth/federated`, body);
  const wrong = await postJson(`${api.baseUrl}/v1/auth/federated`, body, `${FEDERATION_KEY}x`);
  for (const answer of [absent, wrong]) {
    assert.equal(answer.status, 401);
  }

  // Nothing was created by either attempt.
  const users = await db().query<{ count: string }>(
    "select count(*)::text as count from users where email = $1",
    [body.email],
  );
  assert.equal(users.rows[0]?.count, "0");
});

test("the profile and role routes run on Postgres, and a demotion moves the device", {
  skip: SKIP_REASON,
}, async (t) => {
  const api = await startApi(t);

  // Owner: register, verify, create a workspace.
  const ownerEmail = addressFor();
  await postJson(`${api.baseUrl}/v1/auth/register`, { email: ownerEmail, password: PASSWORD });
  const owner = asSession(
    (
      await postJson(`${api.baseUrl}/v1/auth/email/verify`, {
        email: ownerEmail,
        code: codeFromMail(api.mail, 0),
      })
    ).body,
  );
  const created = await postJson(
    `${api.baseUrl}/v1/workspaces`,
    { name: "Live Workspace" },
    owner.accessToken,
  );
  assert.equal(created.status, 201);
  const workspaceId = (created.body as { workspaceId: string }).workspaceId;

  // The owner binds their device to the workspace. `authorize` compares the
  // device's workspace with the one in the path; a user-scoped session has no
  // workspace to compare, so every workspace route would answer 403.
  const ownerSelected = await postJson(
    `${api.baseUrl}/v1/workspaces/${workspaceId}/select`,
    undefined,
    owner.accessToken,
  );
  assert.equal(ownerSelected.status, 200);
  assert.deepEqual(ownerSelected.body, { workspaceId, role: "owner" });

  // Member: register, verify, then join the workspace as an editor.
  const memberEmail = addressFor();
  await postJson(`${api.baseUrl}/v1/auth/register`, { email: memberEmail, password: PASSWORD });
  const member = asSession(
    (
      await postJson(`${api.baseUrl}/v1/auth/email/verify`, {
        email: memberEmail,
        code: codeFromMail(api.mail, 1),
      })
    ).body,
  );
  const added = await postJson(
    `${api.baseUrl}/v1/workspaces/${workspaceId}/members`,
    { userId: member.userId, role: "editor" },
    owner.accessToken,
  );
  assert.equal(added.status, 201);

  // The member selects the workspace: this binds their device with role editor.
  const selected = await postJson(
    `${api.baseUrl}/v1/workspaces/${workspaceId}/select`,
    undefined,
    member.accessToken,
  );
  assert.equal(selected.status, 200);
  assert.deepEqual(selected.body, { workspaceId, role: "editor" });

  // The roster names both members from the users table.
  const roster = await getJson(
    `${api.baseUrl}/v1/workspaces/${workspaceId}/members`,
    owner.accessToken,
  );
  assert.equal(roster.status, 200);
  const members = (
    roster.body as {
      members: ReadonlyArray<{ userId: string; role: string; displayName: string | null }>;
    }
  ).members;
  assert.equal(members.length, 2);
  assert.equal(members.find((entry) => entry.userId === member.userId)?.role, "editor");

  // The profile route writes display_name and reads it back.
  const patched = await fetch(`${api.baseUrl}/v1/account`, {
    method: "PATCH",
    headers: {
      authorization: `Bearer ${member.accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ displayName: "  Ada L.  " }),
  });
  assert.equal(patched.status, 200);
  const profile = await getJson(`${api.baseUrl}/v1/account`, member.accessToken);
  assert.equal((profile.body as { displayName: string }).displayName, "Ada L.");

  // Demote: the membership row and the device snapshot both move.
  const changed = await postJson(
    `${api.baseUrl}/v1/workspaces/${workspaceId}/members/${member.userId}/role`,
    { role: "viewer" },
    owner.accessToken,
  );
  assert.equal(changed.status, 200);
  assert.deepEqual(changed.body, { workspaceId, userId: member.userId, role: "viewer" });

  const device = await db().query<{ role: string | null }>(
    "select role from devices where user_id = $1 and workspace_id = $2",
    [member.userId, workspaceId],
  );
  assert.equal(device.rows[0]?.role, "viewer");
});
