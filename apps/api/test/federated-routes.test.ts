import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createMemoryMembershipPort, createMemoryTokenPort } from "../src/adapters/memory.ts";
import {
  createMemoryAccountPort,
  createMemoryChallengePort,
  createMemoryCredentialPort,
} from "../src/adapters/memory-credentials.ts";
import { createRecordingEmailPort } from "../src/credentials/email.ts";
import { UNAUTHORIZED_MESSAGE } from "../src/errors.ts";
import { federationKeyOf } from "../src/identity.ts";
import { createApiServer } from "../src/server.ts";

/**
 * `POST /v1/auth/federated` — the route ADR-0010 decides.
 *
 * The route is the one place a session is minted without a user credential, so
 * these tests are about the two things that makes it safe to expose: the key is
 * the whole authorization, and an account that already holds a password is
 * refused rather than entered. Everything else — a session shape identical to a
 * password sign-in, an account verified on creation, no credential written — is
 * what makes it useful.
 */

const HMAC_KEY = "route-test-otp-hmac-key";
const FEDERATION_KEY = "route-test-federation-key-0123456789";
const PASSWORD = "correct horse battery staple";
const START = "2026-01-01T00:00:00.000Z";

const UNAUTHORIZED = { code: "unauthorized", message: UNAUTHORIZED_MESSAGE };
const UNSUPPORTED_FEDERATION = {
  code: "unsupported",
  message: "federated sign-in is not available on this server",
};
const INVALID_JSON = { code: "invalid_request", message: "the body is not valid JSON" };
const INVALID_FEDERATED_BODY = {
  code: "invalid_request",
  message: "the federated sign-in body is not valid",
};
const CREDENTIAL_EXISTS = {
  code: "conflict",
  message: "this address already has a password; sign in with it",
};
const RATE_LIMITED = { code: "rate_limited", message: "too many attempts; try again later" };

type JsonResponse = { readonly status: number; readonly body: unknown };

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

const readJson = async (response: Response): Promise<JsonResponse> => ({
  status: response.status,
  body: await response.json(),
});

const post = (
  url: string,
  body: unknown,
  options?: { readonly token?: string; readonly raw?: boolean },
): Promise<Response> => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options?.token !== undefined) {
    headers.authorization = `Bearer ${options.token}`;
  }
  return fetch(url, {
    method: "POST",
    headers,
    body: options?.raw === true ? (body as string) : JSON.stringify(body),
  });
};

const postJson = (
  url: string,
  body: unknown,
  options?: { readonly token?: string; readonly raw?: boolean },
): Promise<JsonResponse> => post(url, body, options).then(readJson);

const asSession = (body: unknown): SessionBody => {
  assert.ok(typeof body === "object" && body !== null);
  return body as SessionBody;
};

const startApi = async (
  t: TestContext,
  options?: {
    readonly federationKey?: string;
    readonly federatedLimit?: number;
  },
) => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const accounts = createMemoryAccountPort();
  const credentials = createMemoryCredentialPort();
  const challenges = createMemoryChallengePort();
  const mail = createRecordingEmailPort();
  const clock = new Date(START);
  let counter = 0;

  const server = createApiServer({
    ports: { devices, memberships },
    accountPorts: { accounts, credentials, challenges, email: mail, hmacKey: HMAC_KEY },
    now: () => clock,
    nextId: () => {
      counter += 1;
      return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, "0")}`;
    },
    // The sign-in delay is real in production; there is no sign-in here, but a
    // route that grew one must not make this suite sleep.
    authSleep: async () => {},
    ...(options?.federationKey === undefined ? {} : { federationKey: options.federationKey }),
    ...(options?.federatedLimit === undefined
      ? {}
      : { rateLimits: { federated: { windowMs: 60 * 1000, limit: options.federatedLimit } } }),
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");

  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  return {
    store: { devices: devices.devices, saved: devices.saved, accounts, credentials },
    mail,
    baseUrl: `http://127.0.0.1:${address.port}`,
  };
};

type Api = Awaited<ReturnType<typeof startApi>>;

const federate = (
  api: Api,
  body: unknown,
  options?: { readonly token?: string; readonly raw?: boolean },
): Promise<JsonResponse> =>
  postJson(`${api.baseUrl}/v1/auth/federated`, body, {
    token: options?.token ?? FEDERATION_KEY,
    ...(options?.raw === undefined ? {} : { raw: options.raw }),
  });

/** Registers and verifies an account the ordinary way, so it holds a password. */
const registerWithPassword = async (api: Api, email: string): Promise<void> => {
  const registered = await postJson(`${api.baseUrl}/v1/auth/register`, {
    email,
    password: PASSWORD,
  });
  assert.equal(registered.status, 201);
  const message = api.mail.sent[api.mail.sent.length - 1];
  assert.ok(message !== undefined);
  const code = /code is (\d{6})/.exec(message.body)?.[1];
  assert.ok(code !== undefined);
  const verified = await postJson(`${api.baseUrl}/v1/auth/email/verify`, { email, code });
  assert.equal(verified.status, 200);
};

test("a new address: an account, a session, and no password anywhere", async (t) => {
  const api = await startApi(t, { federationKey: FEDERATION_KEY });

  const result = await federate(api, { email: "Ada@Example.com", provider: "github" });
  assert.equal(result.status, 200);
  const session = asSession(result.body);

  // A user-scoped device, exactly like a password sign-in: no workspace and no
  // role until the caller selects one against a live membership.
  assert.equal(session.workspaceId, null);
  assert.equal(session.role, null);
  assert.equal(typeof session.accessToken, "string");
  assert.equal(typeof session.refreshToken, "string");

  // The account exists, normalized, and is verified — the provider's
  // confirmation is the proof a six-digit code would otherwise have carried.
  const account = api.store.accounts.accounts.get("ada@example.com");
  assert.ok(account !== undefined);
  assert.equal(account.userId, session.userId);
  assert.equal(account.emailVerifiedAt, START);

  // No credential was written. This is what makes the account enterable by
  // this route a second time, and by nothing else.
  assert.equal(api.store.credentials.credentials.size, 0);

  // No mail either: there is no code to send.
  assert.equal(api.mail.sent.length, 0);
});

test("the session is a real one: it reads /v1/me and refreshes", async (t) => {
  const api = await startApi(t, { federationKey: FEDERATION_KEY });
  const session = asSession(
    (await federate(api, { email: "grace@example.com", provider: "github" })).body,
  );

  const me = await readJson(
    await fetch(`${api.baseUrl}/v1/me`, {
      headers: { authorization: `Bearer ${session.accessToken}` },
    }),
  );
  assert.equal(me.status, 200);
  assert.equal((me.body as { userId?: string }).userId, session.userId);

  const refreshed = await postJson(`${api.baseUrl}/v1/auth/refresh`, {
    refreshToken: session.refreshToken,
  });
  assert.equal(refreshed.status, 200);
  assert.equal(asSession(refreshed.body).userId, session.userId);
});

test("the same address twice is one account, and the second visit says so", async (t) => {
  const api = await startApi(t, { federationKey: FEDERATION_KEY });

  const first = asSession(
    (await federate(api, { email: "linus@example.com", provider: "github" })).body,
  );
  const second = asSession(
    (await federate(api, { email: "Linus@Example.com", provider: "github" })).body,
  );

  // Normalized on the way in, so the second call is the same address, and the
  // answer is a second device on the same user rather than a second account.
  assert.equal(second.userId, first.userId);
  assert.notEqual(second.deviceId, first.deviceId);
  assert.equal(api.store.accounts.accounts.size, 1);
  assert.equal(api.store.saved.length, 2);
});

test("an address with a password is refused, not entered", async (t) => {
  const api = await startApi(t, { federationKey: FEDERATION_KEY });
  await registerWithPassword(api, "victim@example.com");
  const devicesBefore = api.store.saved.length;

  const refused = await federate(api, { email: "victim@example.com", provider: "github" });

  // 409, not 401: the caller's assertion was fine, the account's state is what
  // refused. The message names the way in, because the person needs it.
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.body, CREDENTIAL_EXISTS);

  // Nothing was minted and nothing was changed: the account is still the one
  // the password owns, and that password still works.
  assert.equal(api.store.saved.length, devicesBefore);
  assert.equal(api.store.credentials.credentials.size, 1);
  const signedIn = await postJson(`${api.baseUrl}/v1/auth/sign-in`, {
    email: "victim@example.com",
    password: PASSWORD,
  });
  assert.equal(signedIn.status, 200);
});

test("no key, a wrong key and a short key are one refusal", async (t) => {
  const api = await startApi(t, { federationKey: FEDERATION_KEY });
  const body = { email: "mallory@example.com", provider: "github" };

  const answers = [
    await postJson(`${api.baseUrl}/v1/auth/federated`, body),
    await federate(api, body, { token: "route-test-federation-key-0000000000" }),
    await federate(api, body, { token: FEDERATION_KEY.slice(0, 10) }),
    await federate(api, body, { token: "" }),
  ];

  for (const answer of answers) {
    assert.equal(answer.status, 401);
    // Byte-identical: the status must not say which of the three it was, or a
    // prober learns whether this deployment has a key at all.
    assert.deepEqual(answer.body, UNAUTHORIZED);
  }
  assert.equal(api.store.accounts.accounts.size, 0);
  assert.equal(api.store.saved.length, 0);
});

test("a server with no key has no federated route", async (t) => {
  const api = await startApi(t);

  const result = await federate(api, { email: "nobody@example.com", provider: "github" });

  // `unsupported` before anything is read: without a key there is no way to
  // tell a peer from anyone else, so the route does not half-exist.
  assert.equal(result.status, 501);
  assert.deepEqual(result.body, UNSUPPORTED_FEDERATION);
  assert.equal(api.store.accounts.accounts.size, 0);
});

test("a malformed body is refused before any account is touched", async (t) => {
  const api = await startApi(t, { federationKey: FEDERATION_KEY });

  const cases: readonly unknown[] = [
    {},
    { email: "someone@example.com" },
    { provider: "github" },
    // A provider outside the closed set: "provider" must not mean whatever the
    // caller says it means.
    { email: "someone@example.com", provider: "gitlab" },
    { email: "someone@example.com", provider: 42 },
    // An extra field is a body this route did not agree to read.
    { email: "someone@example.com", provider: "github", role: "owner" },
    { email: "not an address", provider: "github" },
    { email: "", provider: "github" },
  ];

  for (const body of cases) {
    const result = await federate(api, body);
    assert.equal(result.status, 400, `expected 400 for ${JSON.stringify(body)}`);
    assert.deepEqual(result.body, INVALID_FEDERATED_BODY);
  }

  const malformedJson = await federate(api, "{", { raw: true });
  assert.equal(malformedJson.status, 400);
  assert.deepEqual(malformedJson.body, INVALID_JSON);

  assert.equal(api.store.accounts.accounts.size, 0);
});

test("one address cannot mint devices without limit", async (t) => {
  const api = await startApi(t, { federationKey: FEDERATION_KEY, federatedLimit: 2 });
  const body = { email: "loopy@example.com", provider: "github" };

  assert.equal((await federate(api, body)).status, 200);
  assert.equal((await federate(api, body)).status, 200);
  const throttled = await federate(api, body);
  assert.equal(throttled.status, 429);
  assert.deepEqual(throttled.body, RATE_LIMITED);

  // A different address is unaffected: the window is per address, not global.
  assert.equal(
    (await federate(api, { email: "other@example.com", provider: "github" })).status,
    200,
  );
});

test("the answer is the same shape a password sign-in gives", async (t) => {
  const api = await startApi(t, { federationKey: FEDERATION_KEY });
  await registerWithPassword(api, "both@example.com");

  const federated = asSession(
    (await federate(api, { email: "federated@example.com", provider: "github" })).body,
  );
  const signedIn = asSession(
    (
      await postJson(`${api.baseUrl}/v1/auth/sign-in`, {
        email: "both@example.com",
        password: PASSWORD,
      })
    ).body,
  );

  // Same keys, same nulls. The BFF cannot tell the two apart afterwards, which
  // is what lets one cookie path serve both.
  assert.deepEqual(Object.keys(federated).sort(), Object.keys(signedIn).sort());
  assert.equal(federated.workspaceId, signedIn.workspaceId);
  assert.equal(federated.role, signedIn.role);
});

test("the federation key is configuration, and a short one is refused", () => {
  // Absent and blank are absent, not a default: an empty key would be a key
  // everyone knows, and the route answers `unsupported` without one.
  assert.equal(federationKeyOf({}), undefined);
  assert.equal(federationKeyOf({ CODEHAVEN_FEDERATION_KEY: "" }), undefined);
  assert.equal(federationKeyOf({ CODEHAVEN_FEDERATION_KEY: "   " }), undefined);

  const accepted = "a".repeat(32);
  assert.equal(federationKeyOf({ CODEHAVEN_FEDERATION_KEY: accepted }), accepted);

  // Short is a refusal at startup rather than a weaker secret at runtime, and
  // the message names the variable without echoing the value.
  assert.throws(
    () => federationKeyOf({ CODEHAVEN_FEDERATION_KEY: "a".repeat(31) }),
    (error: unknown) =>
      error instanceof Error &&
      error.name === "IdentityConfigurationRefused" &&
      error.message.includes("CODEHAVEN_FEDERATION_KEY") &&
      !error.message.includes("a".repeat(31)),
  );
});
