import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { DeviceId, UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  type MemoryMembershipPort,
  membershipKey,
} from "../src/adapters/memory.ts";
import { createTokenService, type TokenService } from "../src/auth/tokens.ts";
import { UNAUTHORIZED_MESSAGE } from "../src/errors.ts";
import type { MembershipPort } from "../src/ports.ts";
import {
  mintRealtimeTicket,
  type RealtimeTicket,
  TICKET_TTL_MS,
  type TicketVerification,
  verifyRealtimeTicket,
} from "../src/realtime.ts";
import { createApiServer } from "../src/server.ts";

const SECRET = "realtime-test-signing-secret";
const OTHER_SECRET = "a secret this server never held";
const START = "2026-01-01T00:00:00.000Z";

const USER = "11111111-1111-4111-8111-111111111111" as UserId;
const OTHER_USER = "99999999-9999-4999-8999-999999999999" as UserId;
const WORKSPACE = "22222222-2222-4222-8222-222222222222" as WorkspaceId;
const OTHER_WORKSPACE = "33333333-3333-4333-8333-333333333333" as WorkspaceId;
const DEVICE = "44444444-4444-4444-8444-444444444444" as DeviceId;
const OTHER_DEVICE = "55555555-5555-4555-8555-555555555555" as DeviceId;

const FORBIDDEN = { code: "forbidden", message: "the actor is not allowed to perform this action" };
const UNAUTHORIZED = { code: "unauthorized", message: UNAUTHORIZED_MESSAGE };
const UNSUPPORTED_REALTIME = {
  code: "unsupported",
  message: "realtime tickets are not available on this server",
};

const iso = (offsetMs: number): string => new Date(Date.parse(START) + offsetMs).toISOString();

/** A clock stuck at `START + offsetMs`, so every lifetime is exact. */
const at =
  (offsetMs: number): (() => Date) =>
  () =>
    new Date(Date.parse(START) + offsetMs);

const claimsFor = (ticketId: string): RealtimeTicket => ({
  ticketId,
  workspaceId: WORKSPACE,
  userId: USER,
  deviceId: DEVICE,
  expiresAt: iso(TICKET_TTL_MS),
});

/** The payload segment of a ticket, decoded, as the transport would see it. */
const payloadOf = (ticket: string): Record<string, unknown> => {
  const separator = ticket.indexOf(".");
  assert.ok(separator > 0);
  const decoded: unknown = JSON.parse(
    Buffer.from(ticket.slice(0, separator), "base64url").toString("utf8"),
  );
  assert.ok(typeof decoded === "object" && decoded !== null && !Array.isArray(decoded));
  return decoded as Record<string, unknown>;
};

/** The verified claims, or a failed assertion — keeps the happy path short. */
const validClaims = (verification: TicketVerification): RealtimeTicket => {
  assert.equal(verification.status, "valid");
  assert.ok(verification.status === "valid");
  return verification.claims;
};

type JsonResponse = { readonly status: number; readonly body: unknown };

const readJson = async (response: Response): Promise<JsonResponse> => ({
  status: response.status,
  body: await response.json(),
});

test("a minted ticket verifies and returns the claims it was minted with", () => {
  const minted = mintRealtimeTicket({ claims: claimsFor("ticket-1"), secret: SECRET, now: at(0) });
  const claims = validClaims(
    verifyRealtimeTicket({ ticket: minted.ticket, secret: SECRET, now: at(0) }),
  );
  assert.deepEqual(claims, claimsFor("ticket-1"));
  assert.equal(minted.expiresAt, claims.expiresAt);
});

test("the signed payload carries the five claims and no role", () => {
  const minted = mintRealtimeTicket({ claims: claimsFor("ticket-1"), secret: SECRET, now: at(0) });
  const payload = payloadOf(minted.ticket);

  // The doc's invariant, asserted on the decoded JSON: a ticket carries no
  // role authority, so there is no field for one to be cached in.
  assert.deepEqual(Object.keys(payload).sort(), [
    "deviceId",
    "expiresAt",
    "ticketId",
    "userId",
    "workspaceId",
  ]);
  assert.equal("role" in payload, false);
  assert.equal(JSON.stringify(payload).includes("role"), false);

  // And no secret travels in the ticket: it is signed with the key, not
  // encrypted with it, and the key never leaves the server.
  assert.equal(minted.ticket.includes(SECRET), false);
});

test("a tampered payload, a tampered signature and a foreign secret are all rejected", () => {
  const minted = mintRealtimeTicket({ claims: claimsFor("ticket-1"), secret: SECRET, now: at(0) });
  const separator = minted.ticket.indexOf(".");
  const payload = minted.ticket.slice(0, separator);
  const signature = minted.ticket.slice(separator + 1);

  // The claims are changed but the original signature is kept.
  const forgedPayload = Buffer.from(
    JSON.stringify({ ...claimsFor("ticket-1"), workspaceId: OTHER_WORKSPACE }),
    "utf8",
  ).toString("base64url");
  assert.equal(
    verifyRealtimeTicket({
      ticket: `${forgedPayload}.${signature}`,
      secret: SECRET,
      now: at(0),
    }).status,
    "rejected",
  );

  // The payload is genuine but one character of the signature moved.
  const last = signature.slice(-1);
  const flipped = `${signature.slice(0, -1)}${last === "A" ? "B" : "A"}`;
  assert.equal(
    verifyRealtimeTicket({ ticket: `${payload}.${flipped}`, secret: SECRET, now: at(0) }).status,
    "rejected",
  );

  // A ticket minted under a key this server does not hold, and a genuine
  // ticket checked against a key it was not minted with.
  const foreign = mintRealtimeTicket({
    claims: claimsFor("ticket-1"),
    secret: OTHER_SECRET,
    now: at(0),
  });
  assert.equal(
    verifyRealtimeTicket({ ticket: foreign.ticket, secret: SECRET, now: at(0) }).status,
    "rejected",
  );
  assert.equal(
    verifyRealtimeTicket({ ticket: minted.ticket, secret: OTHER_SECRET, now: at(0) }).status,
    "rejected",
  );
});

test("a malformed ticket is rejected and never throws", () => {
  const shapes = [
    "",
    "a",
    "a.b.c",
    ".abc",
    "abc.",
    "AAAA",
    "!!!.!!!",
    "%%%.%%%",
    "not-base64.at-all",
    `${"a".repeat(2048)}.${"b".repeat(43)}`,
  ];
  for (const ticket of shapes) {
    const verification = verifyRealtimeTicket({ ticket, secret: SECRET, now: at(0) });
    assert.equal(verification.status, "rejected", JSON.stringify(ticket.slice(0, 16)));
    assert.deepEqual(verification, { status: "rejected" });
  }
});

test("a ticket expires at its TTL and is valid a millisecond before", () => {
  const minted = mintRealtimeTicket({ claims: claimsFor("ticket-1"), secret: SECRET, now: at(0) });

  assert.equal(
    verifyRealtimeTicket({ ticket: minted.ticket, secret: SECRET, now: at(TICKET_TTL_MS - 1) })
      .status,
    "valid",
  );
  // The expiry instant itself is past: the window is half-open, like every
  // other expiry in this API.
  assert.equal(
    verifyRealtimeTicket({ ticket: minted.ticket, secret: SECRET, now: at(TICKET_TTL_MS) }).status,
    "rejected",
  );
  assert.equal(
    verifyRealtimeTicket({ ticket: minted.ticket, secret: SECRET, now: at(TICKET_TTL_MS + 1) })
      .status,
    "rejected",
  );
});

test("the signer owns the lifetime: default TTL, injected TTL, and no caller-supplied expiry", () => {
  const byDefault = mintRealtimeTicket({
    claims: claimsFor("ticket-1"),
    secret: SECRET,
    now: at(0),
  });
  assert.equal(byDefault.expiresAt, iso(TICKET_TTL_MS));

  const shortLived = mintRealtimeTicket({
    claims: claimsFor("ticket-2"),
    secret: SECRET,
    now: at(0),
    ttlMs: 1000,
  });
  assert.equal(shortLived.expiresAt, iso(1000));
  assert.equal(
    verifyRealtimeTicket({ ticket: shortLived.ticket, secret: SECRET, now: at(1000) }).status,
    "rejected",
  );

  // The signer is authoritative about expiry, and its input type omits the
  // field entirely, so a caller-supplied expiry is unrepresentable rather
  // than merely overridden. The stamped value is the one that verifies, and
  // it is dead exactly at the TTL boundary.
  const stamped = mintRealtimeTicket({ claims: claimsFor("ticket-3"), secret: SECRET, now: at(0) });
  assert.equal(payloadOf(stamped.ticket).expiresAt, iso(TICKET_TTL_MS));
  assert.equal(
    verifyRealtimeTicket({ ticket: stamped.ticket, secret: SECRET, now: at(TICKET_TTL_MS) }).status,
    "rejected",
  );
});

test("two mints differ because of the ticket id, not because of the signature", () => {
  const first = mintRealtimeTicket({ claims: claimsFor("ticket-a"), secret: SECRET, now: at(0) });
  const second = mintRealtimeTicket({ claims: claimsFor("ticket-b"), secret: SECRET, now: at(0) });
  assert.notEqual(first.ticket, second.ticket);

  // Same id, same clock, same claims: the same string. The signature is
  // deterministic, so the id is the only thing that distinguishes two
  // tickets minted in the same millisecond — which is what makes a
  // ticketId worth carrying.
  const again = mintRealtimeTicket({ claims: claimsFor("ticket-a"), secret: SECRET, now: at(0) });
  assert.equal(again.ticket, first.ticket);
  assert.notEqual(payloadOf(first.ticket).ticketId, payloadOf(second.ticket).ticketId);
});

type Api = {
  readonly baseUrl: string;
  readonly store: { readonly memberships: MemoryMembershipPort["memberships"] };
  readonly tokens: TokenService;
};

const startApi = async (
  t: TestContext,
  realtimeSecret?: string,
  membershipPort?: MembershipPort,
): Promise<Api> => {
  const memberships = createMemoryMembershipPort();
  // The device store is deliberately NOT wired to the membership map, so the
  // device row carries no removal and the refusal has to come from a live
  // read somewhere. It comes from two: the authentication, which resolves
  // the actor's role from the membership, and the route's own re-read.
  const devices = createMemoryTokenPort();
  const clock = new Date(START);
  let counter = 0;

  const server = createApiServer({
    ports: { devices, memberships: membershipPort ?? memberships },
    now: () => clock,
    nextId: () => {
      counter += 1;
      return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, "0")}`;
    },
    ...(realtimeSecret === undefined ? {} : { realtimeSecret }),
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
    baseUrl: `http://127.0.0.1:${address.port}`,
    store: { memberships: memberships.memberships },
    tokens: createTokenService({ port: devices, now: () => clock }),
  };
};

let deviceCounter = 0;

/**
 * A device session minted straight through the token service.
 *
 * The ticket route does not care how the caller signed in, and minting
 * directly is the only way to produce a *user-scoped* device — the shape the
 * first-party routes issue before a workspace is chosen. No membership is
 * required to mint one; membership is what the route under test checks.
 */
const mintSession = async (
  api: Api,
  input: { readonly workspaceId?: WorkspaceId; readonly role?: WorkspaceRole },
): Promise<{ readonly accessToken: string; readonly deviceId: DeviceId }> => {
  deviceCounter += 1;
  const deviceId =
    `44444444-4444-4444-8444-${deviceCounter.toString(16).padStart(12, "0")}` as DeviceId;
  const issued = await api.tokens.issue({
    deviceId,
    userId: USER,
    ...(input.workspaceId === undefined ? {} : { workspaceId: input.workspaceId }),
    ...(input.role === undefined ? {} : { role: input.role }),
  });
  return { accessToken: issued.accessToken, deviceId };
};

const addMembership = (api: Api, removedAt?: string): void => {
  api.store.memberships.set(membershipKey(USER, WORKSPACE), {
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
    ...(removedAt === undefined ? {} : { removedAt }),
  });
};

const requestTicket = (api: Api, token?: string, body?: unknown): Promise<JsonResponse> => {
  const headers: Record<string, string> = {};
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers["content-type"] = "application/json";
  }
  return fetch(`${api.baseUrl}/v1/realtime/ticket`, {
    method: "POST",
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).then(readJson);
};

test("a workspace-scoped session mints a ticket that verifies for its own workspace", async (t) => {
  const api = await startApi(t, SECRET);
  const session = await mintSession(api, { workspaceId: WORKSPACE, role: "editor" });
  addMembership(api);

  const result = await requestTicket(api, session.accessToken);
  assert.equal(result.status, 200);
  assert.deepEqual(Object.keys(result.body as object).sort(), ["expiresAt", "ticket"]);

  const body = result.body as { readonly ticket: string; readonly expiresAt: string };
  assert.equal(body.expiresAt, iso(TICKET_TTL_MS));

  const claims = validClaims(
    verifyRealtimeTicket({ ticket: body.ticket, secret: SECRET, now: at(0) }),
  );
  assert.equal(claims.workspaceId, WORKSPACE);
  assert.equal(claims.userId, USER);
  assert.equal(claims.deviceId, session.deviceId);
  assert.equal(claims.expiresAt, body.expiresAt);
  // Still no role, even though the route read the membership to get here.
  assert.equal("role" in payloadOf(body.ticket), false);
});

test("a user-scoped session is refused a ticket: there is no workspace to scope it to", async (t) => {
  const api = await startApi(t, SECRET);
  const session = await mintSession(api, {});

  const result = await requestTicket(api, session.accessToken);
  assert.equal(result.status, 403);
  assert.deepEqual(result.body, FORBIDDEN);
});

test("a member who was removed, or never was one, is refused before the route runs", async (t) => {
  const api = await startApi(t, SECRET);
  const session = await mintSession(api, { workspaceId: WORKSPACE, role: "editor" });

  // No membership row at all: the session is refused at authentication,
  // because the actor's role is read live and there is no row to read.
  const never = await requestTicket(api, session.accessToken);
  assert.equal(never.status, 401);
  assert.deepEqual(never.body, UNAUTHORIZED);

  // A removed membership is the same answer, byte for byte: the caller
  // cannot learn whether the membership existed and was revoked.
  addMembership(api, START);
  const removed = await requestTicket(api, session.accessToken);
  assert.equal(removed.status, 401);
  assert.deepEqual(removed.body, never.body);
});

test("a membership that disappears between authentication and the mint is refused by the route", async (t) => {
  const store = createMemoryMembershipPort();
  let reads = 0;
  // The first read is the authentication's; the second is the route's own
  // re-read. Answering the first and withholding the second is the only way
  // to reach that gate over HTTP now that authentication reads the live
  // membership too — and it is the case the gate exists for: the membership
  // died in the window between the two reads.
  const vanishing: MembershipPort = {
    findMembership: async (userId, workspaceId) => {
      reads += 1;
      return reads === 1 ? store.findMembership(userId, workspaceId) : undefined;
    },
    listOwners: (workspaceId) => store.listOwners(workspaceId),
    listMemberships: (workspaceId) => store.listMemberships(workspaceId),
  };
  const api = await startApi(t, SECRET, vanishing);
  const session = await mintSession(api, { workspaceId: WORKSPACE, role: "editor" });
  store.memberships.set(membershipKey(USER, WORKSPACE), {
    userId: USER,
    workspaceId: WORKSPACE,
    role: "editor",
  });

  const result = await requestTicket(api, session.accessToken);

  assert.equal(result.status, 403);
  assert.deepEqual(result.body, FORBIDDEN);
});

test("a server built without a realtime secret answers unsupported instead of minting", async (t) => {
  const api = await startApi(t);
  const session = await mintSession(api, { workspaceId: WORKSPACE, role: "editor" });
  addMembership(api);

  const result = await requestTicket(api, session.accessToken);
  assert.equal(result.status, 501);
  assert.deepEqual(result.body, UNSUPPORTED_REALTIME);
});

test("no authorization header is unauthorized", async (t) => {
  const api = await startApi(t, SECRET);
  addMembership(api);

  const result = await requestTicket(api);
  assert.equal(result.status, 401);
  assert.deepEqual(result.body, UNAUTHORIZED);
});

test("the ticket carries the caller's identity, not anything from the request", async (t) => {
  const api = await startApi(t, SECRET);
  const session = await mintSession(api, { workspaceId: WORKSPACE, role: "editor" });
  addMembership(api);

  // A body naming someone else's workspace, user and device is ignored
  // rather than parsed: everything the ticket asserts comes from the
  // authenticated device.
  const result = await requestTicket(api, session.accessToken, {
    workspaceId: OTHER_WORKSPACE,
    userId: OTHER_USER,
    deviceId: OTHER_DEVICE,
    ticketId: "forged-ticket-id",
  });
  assert.equal(result.status, 200);

  const body = result.body as { readonly ticket: string };
  const claims = validClaims(
    verifyRealtimeTicket({ ticket: body.ticket, secret: SECRET, now: at(0) }),
  );
  assert.equal(claims.workspaceId, WORKSPACE);
  assert.equal(claims.userId, USER);
  assert.equal(claims.deviceId, session.deviceId);
  assert.notEqual(claims.ticketId, "forged-ticket-id");
});
