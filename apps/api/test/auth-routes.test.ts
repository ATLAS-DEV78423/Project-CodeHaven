import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { UserId, WorkspaceId } from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  membershipKey,
} from "../src/adapters/memory.ts";
import {
  createMemoryAccountPort,
  createMemoryChallengePort,
  createMemoryCredentialPort,
} from "../src/adapters/memory-credentials.ts";
import {
  createMemoryAuditPort,
  createMemoryInvitationPort,
  createMemoryMembershipWritePort,
  createMemoryRepositoryLinkPort,
} from "../src/adapters/memory-invitations.ts";
import { createMemoryWorkspacePort } from "../src/adapters/memory-workspaces.ts";
import { createRecordingEmailPort, type RecordingEmailPort } from "../src/credentials/email.ts";
import { OTP_LENGTH } from "../src/credentials/otp.ts";
import { UNAUTHORIZED_MESSAGE } from "../src/errors.ts";
import { createApiServer } from "../src/server.ts";

const HMAC_KEY = "route-test-otp-hmac-key";
const PASSWORD = "correct horse battery staple";
// Deliberately free of the trivially-weak substrings the strength check
// rejects — including the word "password" itself, which the previous value
// contained and which the route correctly refused with `invalid_request`.
const NEW_PASSWORD = "a brand new passphrase";
const WRONG_PASSWORD = "definitely the wrong one";
const START = "2026-01-01T00:00:00.000Z";
const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const OTHER_WORKSPACE = "33333333-3333-4333-8333-333333333333" as WorkspaceId;

const UNAUTHORIZED = { code: "unauthorized", message: UNAUTHORIZED_MESSAGE };
const FORBIDDEN = { code: "forbidden", message: "the actor is not allowed to perform this action" };
const INVALID_JSON = { code: "invalid_request", message: "the body is not valid JSON" };
const RATE_LIMITED = { code: "rate_limited", message: "too many attempts; try again later" };
const UNSUPPORTED_ACCOUNTS = {
  code: "unsupported",
  message: "accounts are not available on this server",
};

type JsonResponse = { readonly status: number; readonly body: unknown };

/**
 * One session, whichever scope it carries.
 *
 * `workspaceId` and `role` are `null` on a user-scoped device — one issued
 * before a workspace is chosen — and the string values afterwards, so this
 * is the one shape a client parses at every stage of the flow.
 */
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

const iso = (offsetMs: number): string => new Date(Date.parse(START) + offsetMs).toISOString();

const readJson = async (response: Response): Promise<JsonResponse> => ({
  status: response.status,
  body: await response.json(),
});

const post = (url: string, body?: unknown, token?: string): Promise<Response> => {
  const headers: Record<string, string> = {};
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers["content-type"] = "application/json";
  }
  return fetch(url, {
    method: "POST",
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
};

const postJson = (url: string, body?: unknown, token?: string): Promise<JsonResponse> =>
  post(url, body, token).then(readJson);

const getJson = (url: string, token?: string): Promise<JsonResponse> => {
  const headers: Record<string, string> = {};
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  return fetch(url, { headers }).then(readJson);
};

const asSession = (body: unknown): SessionBody => {
  assert.ok(typeof body === "object" && body !== null);
  return body as SessionBody;
};

/** Runs `work` with every console method captured, so a leak cannot hide. */
const captureConsole = async <T>(
  work: () => Promise<T>,
): Promise<{ readonly result: T; readonly lines: readonly string[] }> => {
  const lines: string[] = [];
  const sink = (...args: unknown[]): void => {
    lines.push(args.map((arg) => String(arg)).join(" "));
  };
  const original = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
    debug: console.debug,
  };
  console.log = sink;
  console.info = sink;
  console.warn = sink;
  console.error = sink;
  console.debug = sink;
  try {
    const result = await work();
    return { result, lines };
  } finally {
    Object.assign(console, original);
  }
};

/** The code the delivery port carried, read the way a user would. */
const codeFromMail = (mail: RecordingEmailPort, index: number): string => {
  const message = mail.sent[index];
  assert.ok(message !== undefined);
  const match = /code is (\d{6})/.exec(message.body);
  const code = match?.[1];
  assert.ok(code !== undefined);
  return code;
};

/** A well-formed code that is certainly not the one issued. */
const otherCode = (code: string): string =>
  ((Number(code) + 1) % 10 ** OTP_LENGTH).toString().padStart(OTP_LENGTH, "0");

type RateLimits = {
  readonly register?: { readonly windowMs: number; readonly limit: number };
  readonly otpRequest?: { readonly windowMs: number; readonly limit: number };
  readonly resetRequest?: { readonly windowMs: number; readonly limit: number };
};

const startApi = async (t: TestContext, rateLimits?: RateLimits) => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const invitations = createMemoryInvitationPort();
  const membershipWrites = createMemoryMembershipWritePort(memberships.memberships);
  const audit = createMemoryAuditPort();
  const repositoryLinks = createMemoryRepositoryLinkPort();
  const workspaces = createMemoryWorkspacePort({ memberships: memberships.memberships });
  const accounts = createMemoryAccountPort();
  const credentials = createMemoryCredentialPort();
  const challenges = createMemoryChallengePort();
  const mail = createRecordingEmailPort();
  let clock = new Date(START);
  let counter = 0;
  const sleeps: number[] = [];

  const server = createApiServer({
    ports: { devices, memberships },
    invitationPorts: { invitations, membershipWrites, audit, repositoryLinks },
    workspacePorts: { workspaces, membershipWrites, audit, repositoryLinks },
    accountPorts: { accounts, credentials, challenges, email: mail, hmacKey: HMAC_KEY },
    now: () => clock,
    nextId: () => {
      counter += 1;
      return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, "0")}`;
    },
    // The bounded progressive delay is observed, not slept: the service
    // asks for a duration and the route's caller records it.
    authSleep: async (ms) => {
      sleeps.push(ms);
    },
    ...(rateLimits === undefined ? {} : { rateLimits }),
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
    store: {
      devices: devices.devices,
      memberships: memberships.memberships,
      invitations: invitations.invitations,
      audit: audit.events,
      accounts: accounts.accounts,
      credentials: credentials.credentials,
      challenges: challenges.challenges,
    },
    mail,
    sleeps,
    baseUrl: `http://127.0.0.1:${address.port}`,
    advance: (ms: number): void => {
      clock = new Date(clock.getTime() + ms);
    },
  };
};

type Api = Awaited<ReturnType<typeof startApi>>;

/** Registers and answers with the verification code the delivery port carried. */
const register = async (api: Api, email: string): Promise<string> => {
  const result = await postJson(`${api.baseUrl}/v1/auth/register`, { email, password: PASSWORD });
  assert.equal(result.status, 201);
  assert.deepEqual(result.body, { registered: true });
  return codeFromMail(api.mail, api.mail.sent.length - 1);
};

const verify = (api: Api, email: string, code: string): Promise<JsonResponse> =>
  postJson(`${api.baseUrl}/v1/auth/email/verify`, { email, code });

const signIn = (api: Api, email: string, password: string): Promise<JsonResponse> =>
  postJson(`${api.baseUrl}/v1/auth/sign-in`, { email, password });

const refresh = (api: Api, refreshToken: string): Promise<JsonResponse> =>
  postJson(`${api.baseUrl}/v1/auth/refresh`, { refreshToken });

const requestOtp = (api: Api, email: string, purpose: string): Promise<JsonResponse> =>
  postJson(`${api.baseUrl}/v1/auth/otp/request`, { email, purpose });

const verifyOtp = (api: Api, email: string, code: string, purpose: string): Promise<JsonResponse> =>
  postJson(`${api.baseUrl}/v1/auth/otp/verify`, { email, code, purpose });

test("the create-account flow: register, verify, a user-scoped session, create, select", async (t) => {
  const api = await startApi(t);

  // 1. Registration creates an unverified account and mails a code. The
  //    envelope is the one a taken address gets too (see the enumeration
  //    test), and no code is in it.
  const registered = await postJson(`${api.baseUrl}/v1/auth/register`, {
    email: "Alice@Example.com",
    password: PASSWORD,
    displayName: "Alice",
    deviceLabel: "Alice's laptop",
  });
  assert.equal(registered.status, 201);
  assert.deepEqual(registered.body, { registered: true });

  assert.equal(api.mail.sent.length, 1);
  assert.equal(api.mail.sent[0]?.to, "alice@example.com");
  assert.match(api.mail.sent[0]?.subject ?? "", /verify/i);
  const code = codeFromMail(api.mail, 0);

  // 2. Verification consumes the code and marks the address verified.
  const verified = await verify(api, "Alice@Example.com", code);
  assert.equal(verified.status, 200);

  // 3. The session is user-scoped: no workspace and no role, reported as
  //    null so a client parses one shape before and after selection.
  const session = asSession(verified.body);
  assert.equal(session.workspaceId, null);
  assert.equal(session.role, null);
  assert.match(session.accessToken, /^[A-Za-z0-9_-]{43}$/);
  assert.match(session.refreshToken, /^[A-Za-z0-9_-]{43}$/);

  const me = await getJson(`${api.baseUrl}/v1/me`, session.accessToken);
  assert.equal(me.status, 200);
  assert.deepEqual(me.body, { userId: session.userId, workspaceId: null, workspaces: [] });

  // 4. An authenticated account with a verified email creates a workspace
  //    and becomes its single owner.
  const created = await postJson(
    `${api.baseUrl}/v1/workspaces`,
    { name: "Harbor" },
    session.accessToken,
  );
  assert.equal(created.status, 201);
  const workspaceId = (created.body as { workspaceId: string }).workspaceId;
  assert.equal((created.body as { role: string }).role, "owner");

  // 5. Selection binds the device to the workspace through the
  //    membership-backed route, and /v1/me reports it afterwards.
  const selected = await post(
    `${api.baseUrl}/v1/workspaces/${workspaceId}/select`,
    undefined,
    session.accessToken,
  );
  assert.equal(selected.status, 200);
  assert.deepEqual(await selected.json(), { workspaceId, role: "owner" });

  const meAfter = await getJson(`${api.baseUrl}/v1/me`, session.accessToken);
  assert.equal(meAfter.status, 200);
  assert.deepEqual(meAfter.body, {
    userId: session.userId,
    workspaceId,
    workspaces: [{ workspaceId, name: "Harbor", role: "owner" }],
  });

  // The binding was written by select, not by sign-in: the device row
  // carries it, and the membership it was checked against is the owner
  // membership the create route wrote.
  const device = api.store.devices.get(session.deviceId);
  assert.equal(device?.workspaceId, workspaceId);
  assert.equal(device?.role, "owner");
  assert.equal(
    api.store.memberships.get(membershipKey(session.userId, workspaceId))?.role,
    "owner",
  );
});

test("sign-in issues a session after verification, and every refusal shares one envelope", async (t) => {
  const api = await startApi(t);
  const aliceCode = await register(api, "alice@example.com");
  assert.equal((await verify(api, "alice@example.com", aliceCode)).status, 200);
  await register(api, "bob@example.com"); // registered, never verified
  const carolCode = await register(api, "carol@example.com");
  await verify(api, "carol@example.com", carolCode);

  // A correct password after verification issues a user-scoped session.
  const good = await signIn(api, "alice@example.com", PASSWORD);
  assert.equal(good.status, 200);
  const session = asSession(good.body);
  assert.equal(session.workspaceId, null);
  assert.equal(session.role, null);
  assert.equal((await getJson(`${api.baseUrl}/v1/me`, session.accessToken)).status, 200);

  // Five wrong passwords lock the account; every attempt on the way and
  // the locked one after share the one refusal.
  const lockedAttempts: JsonResponse[] = [];
  for (let attempt = 0; attempt < 5; attempt += 1) {
    lockedAttempts.push(await signIn(api, "carol@example.com", WRONG_PASSWORD));
  }
  const locked = await signIn(api, "carol@example.com", PASSWORD);

  const wrongPassword = await signIn(api, "alice@example.com", WRONG_PASSWORD);
  const unknownEmail = await signIn(api, "nobody@example.com", PASSWORD);
  const unverified = await signIn(api, "bob@example.com", PASSWORD);

  for (const result of [wrongPassword, unknownEmail, unverified, locked, ...lockedAttempts]) {
    assert.equal(result.status, 401);
    assert.deepEqual(result.body, UNAUTHORIZED);
  }

  // The bounded progressive delay ran on every refusal and never
  // exceeded its cap.
  assert.equal(api.sleeps.length, 9);
  for (const ms of api.sleeps) {
    assert.ok(ms >= 250 && ms <= 2000, `delay ${ms} outside the bound`);
  }
});

test("no enumeration: a taken address, an unknown address and a real one share every envelope", async (t) => {
  const api = await startApi(t);
  const first = await postJson(`${api.baseUrl}/v1/auth/register`, {
    email: "alice@example.com",
    password: PASSWORD,
  });
  assert.equal(first.status, 201);

  // The same address, differently cased: the same envelope, no second
  // account, no second mail.
  const second = await postJson(`${api.baseUrl}/v1/auth/register`, {
    email: "ALICE@example.com",
    password: PASSWORD,
  });
  assert.equal(second.status, 201);
  assert.equal(JSON.stringify(second.body), JSON.stringify(first.body));
  assert.equal(api.store.accounts.size, 1);
  assert.equal(api.mail.sent.length, 1);

  // A weak password and a malformed address are the caller's own errors
  // and may be named; a taken address may not.
  const weak = await postJson(`${api.baseUrl}/v1/auth/register`, {
    email: "alice@example.com",
    password: "short",
  });
  assert.equal(weak.status, 400);
  assert.equal((weak.body as { code: string }).code, "invalid_request");

  // otp/request: one envelope for a known and an unknown address.
  const knownOtp = await requestOtp(api, "alice@example.com", "login");
  const unknownOtp = await requestOtp(api, "nobody@example.com", "login");
  assert.deepEqual(knownOtp.body, { requested: true });
  assert.equal(unknownOtp.status, 200);
  assert.equal(JSON.stringify(unknownOtp.body), JSON.stringify(knownOtp.body));
  // The known address got a code; the unknown one got nothing.
  assert.equal(api.mail.sent.length, 2);

  // password/reset/request: the same collapse.
  const knownReset = await postJson(`${api.baseUrl}/v1/auth/password/reset/request`, {
    email: "alice@example.com",
  });
  const unknownReset = await postJson(`${api.baseUrl}/v1/auth/password/reset/request`, {
    email: "nobody@example.com",
  });
  assert.deepEqual(knownReset.body, { requested: true });
  assert.equal(JSON.stringify(unknownReset.body), JSON.stringify(knownReset.body));
  assert.equal(api.mail.sent.length, 3);
});

test("OTP: a login code signs in, a code is bound to its purpose, and failures share one response", async (t) => {
  const api = await startApi(t);
  const code = await register(api, "alice@example.com");
  assert.equal((await verify(api, "alice@example.com", code)).status, 200);

  // Passwordless login: the code mails, the verify issues a session.
  assert.deepEqual((await requestOtp(api, "alice@example.com", "login")).body, { requested: true });
  const loginCode = codeFromMail(api.mail, 1);
  const signedIn = await verifyOtp(api, "alice@example.com", loginCode, "login");
  assert.equal(signedIn.status, 200);
  const session = asSession(signedIn.body);
  assert.equal(session.workspaceId, null);
  assert.equal(session.role, null);
  assert.equal((await getJson(`${api.baseUrl}/v1/me`, session.accessToken)).status, 200);

  // A code issued for login is dead under every other purpose, and the
  // wrong-purpose attempt does not spend it.
  await requestOtp(api, "alice@example.com", "login");
  const secondCode = codeFromMail(api.mail, 2);
  const wrongPurpose = await verifyOtp(api, "alice@example.com", secondCode, "email_verification");
  assert.equal(wrongPurpose.status, 401);
  assert.deepEqual(wrongPurpose.body, UNAUTHORIZED);
  const afterWrongPurpose = await verifyOtp(api, "alice@example.com", secondCode, "login");
  assert.equal(afterWrongPurpose.status, 200);

  // Wrong, expired and replayed codes share one response.
  await requestOtp(api, "alice@example.com", "login");
  const thirdCode = codeFromMail(api.mail, 3);
  const wrong = await verifyOtp(api, "alice@example.com", otherCode(thirdCode), "login");
  assert.equal(wrong.status, 401);

  await requestOtp(api, "alice@example.com", "login");
  const fourthCode = codeFromMail(api.mail, 4);
  api.advance(11 * MINUTE); // past the ten-minute lifetime
  const expired = await verifyOtp(api, "alice@example.com", fourthCode, "login");
  assert.equal(expired.status, 401);

  await requestOtp(api, "alice@example.com", "login");
  const fifthCode = codeFromMail(api.mail, 5);
  assert.equal((await verifyOtp(api, "alice@example.com", fifthCode, "login")).status, 200);
  const replayed = await verifyOtp(api, "alice@example.com", fifthCode, "login");
  assert.equal(replayed.status, 401);

  for (const result of [wrong, expired, replayed]) {
    assert.deepEqual(result.body, UNAUTHORIZED);
  }
});

test("password reset: the new password works, the old one does not, and everything issued before is dead", async (t) => {
  const api = await startApi(t);
  const code = await register(api, "alice@example.com");
  assert.equal((await verify(api, "alice@example.com", code)).status, 200);

  // A session minted before the reset, with a working refresh token.
  const before = asSession((await signIn(api, "alice@example.com", PASSWORD)).body);
  assert.equal((await refresh(api, before.refreshToken)).status, 200);

  // An outstanding login OTP, mailed before the reset.
  await requestOtp(api, "alice@example.com", "login");
  const loginCode = codeFromMail(api.mail, 1);

  const requested = await postJson(`${api.baseUrl}/v1/auth/password/reset/request`, {
    email: "alice@example.com",
  });
  assert.deepEqual(requested.body, { requested: true });
  const resetCode = codeFromMail(api.mail, 2);

  const completed = await postJson(`${api.baseUrl}/v1/auth/password/reset/complete`, {
    email: "alice@example.com",
    code: resetCode,
    newPassword: NEW_PASSWORD,
  });
  assert.equal(completed.status, 200);
  assert.deepEqual(completed.body, { reset: true });

  // The new password works; the old one does not.
  assert.equal((await signIn(api, "alice@example.com", NEW_PASSWORD)).status, 200);
  assert.equal((await signIn(api, "alice@example.com", PASSWORD)).status, 401);

  // Every device session died with the reset: the access token and the
  // refresh token minted before it are both dead, and the device row
  // carries the revocation.
  assert.equal((await getJson(`${api.baseUrl}/v1/me`, before.accessToken)).status, 401);
  assert.equal((await refresh(api, before.refreshToken)).status, 401);
  assert.equal(api.store.devices.get(before.deviceId)?.revokedAt, START);

  // The outstanding OTP was invalidated with the sessions.
  const spentOtp = await verifyOtp(api, "alice@example.com", loginCode, "login");
  assert.equal(spentOtp.status, 401);
  assert.deepEqual(spentOtp.body, UNAUTHORIZED);

  // The reset challenge is spent: a second complete with the same code
  // is refused, with the same envelope.
  const replay = await postJson(`${api.baseUrl}/v1/auth/password/reset/complete`, {
    email: "alice@example.com",
    code: resetCode,
    newPassword: NEW_PASSWORD,
  });
  assert.equal(replay.status, 401);
  assert.deepEqual(replay.body, UNAUTHORIZED);
});

test("a user-scoped session is refused every workspace-scoped action", async (t) => {
  const api = await startApi(t);
  const code = await register(api, "alice@example.com");
  const verified = await verify(api, "alice@example.com", code);
  assert.equal(verified.status, 200);
  const session = asSession(verified.body);
  assert.equal(session.workspaceId, null);

  // The invitation surface refuses the session, and creates nothing.
  const create = await postJson(
    `${api.baseUrl}/v1/invitations`,
    { role: "viewer", expiresAt: iso(HOUR) },
    session.accessToken,
  );
  assert.equal(create.status, 403);
  assert.deepEqual(create.body, FORBIDDEN);
  const list = await getJson(`${api.baseUrl}/v1/invitations`, session.accessToken);
  assert.equal(list.status, 403);
  assert.deepEqual(list.body, FORBIDDEN);
  assert.equal(api.store.invitations.size, 0);

  // The member route refuses it too.
  const members = await postJson(
    `${api.baseUrl}/v1/workspaces/${OTHER_WORKSPACE}/members`,
    { userId: session.userId, role: "viewer" },
    session.accessToken,
  );
  assert.equal(members.status, 403);
  assert.deepEqual(members.body, FORBIDDEN);

  // Select is the route that binds a user-scoped device, and it binds
  // only against a live membership: a workspace the caller does not
  // belong to is refused, not selected.
  const select = await post(
    `${api.baseUrl}/v1/workspaces/${OTHER_WORKSPACE}/select`,
    undefined,
    session.accessToken,
  );
  assert.equal(select.status, 403);
  assert.deepEqual(await select.json(), FORBIDDEN);

  // The reads the session is allowed stay open: its own workspace list
  // is its live memberships, and there are none yet.
  const workspaces = await getJson(`${api.baseUrl}/v1/workspaces`, session.accessToken);
  assert.equal(workspaces.status, 200);
  assert.deepEqual(workspaces.body, { workspaces: [] });
});

test("register, otp/request and reset/request are rate limited, and the window resets", async (t) => {
  const api = await startApi(t, {
    register: { windowMs: MINUTE, limit: 2 },
    otpRequest: { windowMs: MINUTE, limit: 2 },
    resetRequest: { windowMs: MINUTE, limit: 2 },
  });

  const registerBody = { email: "alice@example.com", password: PASSWORD };
  assert.equal((await postJson(`${api.baseUrl}/v1/auth/register`, registerBody)).status, 201);
  assert.equal((await postJson(`${api.baseUrl}/v1/auth/register`, registerBody)).status, 201);
  const limitedRegister = await postJson(`${api.baseUrl}/v1/auth/register`, registerBody);
  assert.equal(limitedRegister.status, 429);
  assert.deepEqual(limitedRegister.body, RATE_LIMITED);

  const otpBody = { email: "alice@example.com", purpose: "login" };
  assert.equal((await postJson(`${api.baseUrl}/v1/auth/otp/request`, otpBody)).status, 200);
  assert.equal((await postJson(`${api.baseUrl}/v1/auth/otp/request`, otpBody)).status, 200);
  const limitedOtp = await postJson(`${api.baseUrl}/v1/auth/otp/request`, otpBody);
  assert.equal(limitedOtp.status, 429);
  assert.deepEqual(limitedOtp.body, RATE_LIMITED);

  const resetBody = { email: "alice@example.com" };
  const firstReset = await postJson(`${api.baseUrl}/v1/auth/password/reset/request`, resetBody);
  assert.equal(firstReset.status, 200);
  const secondReset = await postJson(`${api.baseUrl}/v1/auth/password/reset/request`, resetBody);
  assert.equal(secondReset.status, 200);
  const limitedReset = await postJson(`${api.baseUrl}/v1/auth/password/reset/request`, resetBody);
  assert.equal(limitedReset.status, 429);
  assert.deepEqual(limitedReset.body, RATE_LIMITED);

  // The 429 names no route and no account state: all three are one answer.
  assert.equal(JSON.stringify(limitedRegister.body), JSON.stringify(limitedOtp.body));
  assert.equal(JSON.stringify(limitedRegister.body), JSON.stringify(limitedReset.body));

  // The window resets when the injected clock advances.
  api.advance(MINUTE);
  assert.equal((await postJson(`${api.baseUrl}/v1/auth/register`, registerBody)).status, 201);
  assert.equal((await postJson(`${api.baseUrl}/v1/auth/otp/request`, otpBody)).status, 200);
  const afterWindow = await postJson(`${api.baseUrl}/v1/auth/password/reset/request`, resetBody);
  assert.equal(afterWindow.status, 200);
});

test("no code and no password reaches a console line, an audit event, or a stored record", async (t) => {
  const api = await startApi(t);

  const { result, lines } = await captureConsole(async () => {
    const registered = await postJson(`${api.baseUrl}/v1/auth/register`, {
      email: "alice@example.com",
      password: PASSWORD,
    });
    assert.equal(registered.status, 201);
    const code = codeFromMail(api.mail, 0);
    const verified = await verify(api, "alice@example.com", code);
    assert.equal(verified.status, 200);
    const session = asSession(verified.body);
    // A workspace action inside the capture, so the audit trail is
    // exercised too: it records ids and result codes only.
    const created = await postJson(
      `${api.baseUrl}/v1/workspaces`,
      { name: "Harbor" },
      session.accessToken,
    );
    assert.equal(created.status, 201);
    const requested = await postJson(`${api.baseUrl}/v1/auth/password/reset/request`, {
      email: "alice@example.com",
    });
    assert.deepEqual(requested.body, { requested: true });
    const resetCode = codeFromMail(api.mail, 1);
    const completed = await postJson(`${api.baseUrl}/v1/auth/password/reset/complete`, {
      email: "alice@example.com",
      code: resetCode,
      newPassword: NEW_PASSWORD,
    });
    assert.equal(completed.status, 200);
    return { code, resetCode };
  });

  const secrets = [result.code, result.resetCode, PASSWORD, NEW_PASSWORD];
  for (const line of lines) {
    for (const secret of secrets) {
      assert.equal(line.includes(secret), false);
    }
  }
  // The one audit event the flow wrote carries neither.
  assert.equal(api.store.audit.length, 1);
  const auditText = JSON.stringify(api.store.audit);
  for (const secret of secrets) {
    assert.equal(auditText.includes(secret), false);
  }
  // Nor does any stored record: the challenge keeps only the keyed hash
  // and the credential only the Argon2id digest.
  const storedText = JSON.stringify([
    ...api.store.accounts.values(),
    ...api.store.credentials.values(),
    ...api.store.challenges.values(),
  ]);
  for (const secret of secrets) {
    assert.equal(storedText.includes(secret), false);
  }
});

test("a malformed JSON body returns invalid_request on every route", async (t) => {
  const api = await startApi(t);

  const shapes: readonly { readonly path: string; readonly body: unknown }[] = [
    { path: "/v1/auth/register", body: { password: PASSWORD } },
    { path: "/v1/auth/email/verify", body: { email: "alice@example.com" } },
    { path: "/v1/auth/sign-in", body: { email: "alice@example.com" } },
    { path: "/v1/auth/otp/request", body: { email: "alice@example.com" } },
    { path: "/v1/auth/otp/verify", body: { email: "alice@example.com", code: "123456" } },
    {
      path: "/v1/auth/password/reset/request",
      body: { email: "alice@example.com", unexpected: true },
    },
    {
      path: "/v1/auth/password/reset/complete",
      body: { email: "alice@example.com", code: "123456" },
    },
  ];
  for (const shape of shapes) {
    const brokenJson = await fetch(`${api.baseUrl}${shape.path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    assert.equal(brokenJson.status, 400, shape.path);
    assert.deepEqual(await brokenJson.json(), INVALID_JSON);

    const wrongShape = await postJson(`${api.baseUrl}${shape.path}`, shape.body);
    assert.equal(wrongShape.status, 400, shape.path);
    assert.equal((wrongShape.body as { code: string }).code, "invalid_request");
  }

  // Field-level refusals: the caller's own errors, each named.
  const badEmail = await postJson(`${api.baseUrl}/v1/auth/register`, {
    email: "not-an-email",
    password: PASSWORD,
  });
  assert.equal(badEmail.status, 400);
  const weakPassword = await postJson(`${api.baseUrl}/v1/auth/register`, {
    email: "alice@example.com",
    password: "short",
  });
  assert.equal(weakPassword.status, 400);
  const badPurpose = await postJson(`${api.baseUrl}/v1/auth/otp/request`, {
    email: "alice@example.com",
    purpose: "emperor",
  });
  assert.equal(badPurpose.status, 400);
  const badCode = await postJson(`${api.baseUrl}/v1/auth/otp/verify`, {
    email: "alice@example.com",
    code: "12345",
    purpose: "login",
  });
  assert.equal(badCode.status, 400);
  const longLabel = await postJson(`${api.baseUrl}/v1/auth/register`, {
    email: "alice@example.com",
    password: PASSWORD,
    deviceLabel: "x".repeat(121),
  });
  assert.equal(longLabel.status, 400);
  const weakNewPassword = await postJson(`${api.baseUrl}/v1/auth/password/reset/complete`, {
    email: "alice@example.com",
    code: "123456",
    newPassword: "short",
  });
  assert.equal(weakNewPassword.status, 400);
  assert.deepEqual(weakNewPassword.body, {
    code: "invalid_request",
    message: "the new password is not acceptable",
  });
});

test("the fixture-session seam is closed without the flag and open with it", async (t) => {
  const api = await startApi(t);
  const userId = "11111111-1111-4111-8111-111111111111" as UserId;
  const body = { userId, workspaceId: OTHER_WORKSPACE, role: "owner" };
  api.store.memberships.set(membershipKey(userId, OTHER_WORKSPACE), {
    userId,
    workspaceId: OTHER_WORKSPACE,
    role: "owner",
  });

  // Production never sets the flag: the seam answers `unsupported`, and
  // names the real sign-in.
  delete process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS;
  const closed = await postJson(`${api.baseUrl}/v1/auth/fixture-session`, body);
  assert.equal(closed.status, 501);
  assert.deepEqual(closed.body, {
    code: "unsupported",
    message:
      "fixture-session sign-in is disabled; use POST /v1/auth/sign-in with an email and password",
  });

  // Tests set it, and the seam mints a workspace-scoped session without a
  // credential round-trip.
  process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";
  try {
    const open = await postJson(`${api.baseUrl}/v1/auth/fixture-session`, body);
    assert.equal(open.status, 200);
    const session = asSession(open.body);
    assert.equal(session.workspaceId, OTHER_WORKSPACE);
    assert.equal(session.role, "owner");
  } finally {
    delete process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS;
  }
});

test("the fixture-session seam stays closed in production even when the flag is set", async (t) => {
  // The seam trusts a body-named identity, so the flag must not be able to
  // reopen it once `NODE_ENV` says production. A deployment that sets the flag
  // by mistake — or a caller that treats the flag, not the environment, as the
  // production guard — still gets `unsupported`, never a session minted from an
  // unauthenticated request body.
  const api = await startApi(t);
  const userId = "11111111-1111-4111-8111-111111111111" as UserId;
  const body = { userId, workspaceId: OTHER_WORKSPACE, role: "owner" };
  api.store.memberships.set(membershipKey(userId, OTHER_WORKSPACE), {
    userId,
    workspaceId: OTHER_WORKSPACE,
    role: "owner",
  });

  const priorFlag = process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS;
  const priorNodeEnv = process.env.NODE_ENV;
  t.after(() => {
    if (priorFlag === undefined) delete process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS;
    else process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = priorFlag;
    if (priorNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = priorNodeEnv;
  });

  process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";
  process.env.NODE_ENV = "production";
  const refused = await postJson(`${api.baseUrl}/v1/auth/fixture-session`, body);
  assert.equal(refused.status, 501);
  assert.deepEqual(refused.body, {
    code: "unsupported",
    message:
      "fixture-session sign-in is disabled; use POST /v1/auth/sign-in with an email and password",
  });
});

test("a server without the account ports answers unsupported, not a half-working route", async (t) => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const server = createApiServer({ ports: { devices, memberships } });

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

  for (const path of [
    "/v1/auth/register",
    "/v1/auth/email/verify",
    "/v1/auth/sign-in",
    "/v1/auth/otp/request",
    "/v1/auth/otp/verify",
    "/v1/auth/password/reset/request",
    "/v1/auth/password/reset/complete",
  ]) {
    const response = await postJson(`http://127.0.0.1:${address.port}${path}`, {
      email: "alice@example.com",
      password: PASSWORD,
      code: "123456",
      purpose: "login",
      newPassword: NEW_PASSWORD,
    });
    assert.equal(response.status, 501, path);
    assert.deepEqual(response.body, UNSUPPORTED_ACCOUNTS);
  }
});
