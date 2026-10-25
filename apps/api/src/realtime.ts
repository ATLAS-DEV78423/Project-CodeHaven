// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so node:crypto and Buffer resolve.
/// <reference types="node" />
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  type DeviceId,
  deviceIdSchema,
  type UserId,
  userIdSchema,
  type WorkspaceId,
  workspaceIdSchema,
} from "@codehaven/contracts";

/**
 * The doc's recommended maximum ticket lifetime: two minutes.
 *
 * Short on purpose. A ticket is a bearer credential for one workspace's
 * private channel, so its value to a thief decays with its lifetime, and a
 * membership removed after it was minted stops being usable within this
 * window even before the transport closes the socket.
 */
export const TICKET_TTL_MS = 2 * 60 * 1000;

/**
 * What a ticket asserts: which workspace, which user, which device, until when.
 *
 * There is deliberately no role here. The design says a ticket carries no
 * role authority and does not authorize database reads: a role cached in a
 * connection credential would be exactly the stale claim the design forbids,
 * because a membership demoted mid-connection would keep its old powers. The
 * transport uses these four facts to pick a topic and nothing else.
 */
export type RealtimeTicket = {
  readonly ticketId: string;
  readonly workspaceId: WorkspaceId;
  readonly userId: UserId;
  readonly deviceId: DeviceId;
  readonly expiresAt: string;
};

/** The opaque string a client hands to the realtime provider, plus its expiry. */
export type MintedTicket = {
  readonly ticket: string;
  readonly expiresAt: string;
};

/**
 * The one verification outcome.
 *
 * Malformed, tampered, expired and wrong-secret all collapse into this single
 * `rejected`, so a caller — and anyone observing the transport's refusal —
 * cannot tell which check failed. Explaining the failure would turn the
 * verifier into an oracle for a ticket's structure.
 */
export type TicketVerification =
  | { readonly status: "valid"; readonly claims: RealtimeTicket }
  | { readonly status: "rejected" };

/**
 * A ticket is a few hundred characters; anything longer is not one this
 * server minted. The bound exists so a hostile transport cannot make the
 * verifier hash an arbitrarily large string.
 */
const MAX_TICKET_LENGTH = 1024;

/** The one rejection, shared so every failure is byte-identical. */
const REJECTED: TicketVerification = { status: "rejected" };

/**
 * base64url(HMAC-SHA256(payload, secret)).
 *
 * The signature covers the encoded payload — the exact text that travels —
 * so re-encoding the JSON differently cannot produce a different signature
 * over the same claims.
 */
const sign = (payload: string, secret: string): string =>
  createHmac("sha256", secret).update(payload, "utf8").digest("base64url");

/**
 * Mint a workspace-scoped ticket.
 *
 * The signer owns the lifetime: `expiresAt` is always `now + ttlMs`, whatever
 * the caller put in `claims`. A route that could name its own expiry could
 * mint a ticket outliving the membership it was checked against, which is
 * the one thing the short lifetime exists to prevent.
 *
 * The payload is rebuilt field by field rather than spread from `claims`, so
 * the signed JSON carries exactly these five fields — an extra property a
 * caller passed at runtime cannot reach the payload, and in particular no
 * role can ever be smuggled in.
 *
 * Neither the ticket nor the secret is logged here or anywhere else.
 */
export const mintRealtimeTicket = (input: {
  /**
   * The claims to sign. `expiresAt` is omitted from the input on purpose: the
   * minter always derives it from its own clock and TTL, so a caller cannot
   * mint a long-lived ticket by passing a later expiry. The type makes that
   * unrepresentable rather than merely discouraged.
   */
  readonly claims: Omit<RealtimeTicket, "expiresAt">;
  readonly secret: string;
  readonly now: () => Date;
  readonly ttlMs?: number;
}): MintedTicket => {
  const ttlMs = input.ttlMs ?? TICKET_TTL_MS;
  const expiresAt = new Date(input.now().getTime() + ttlMs).toISOString();
  const claims: RealtimeTicket = {
    ticketId: input.claims.ticketId,
    workspaceId: input.claims.workspaceId,
    userId: input.claims.userId,
    deviceId: input.claims.deviceId,
    expiresAt,
  };
  const payload = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  return { ticket: `${payload}.${sign(payload, input.secret)}`, expiresAt };
};

/**
 * The claims a payload carries, or `undefined` when it is not this shape.
 *
 * The signature has already been checked when this runs, so the payload came
 * from this server. The shape check is still worth doing: it is what keeps a
 * malformed payload from being handed to the transport as if it were a
 * workspace id, and it is what makes the returned object exactly
 * `RealtimeTicket` — any other field in the JSON is dropped rather than
 * forwarded, so a payload can never carry a role to the caller.
 */
const parseClaims = (payload: string): RealtimeTicket | undefined => {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const ticketId = record.ticketId;
  if (typeof ticketId !== "string" || ticketId.length === 0) {
    return undefined;
  }
  const workspaceId = workspaceIdSchema.safeParse(record.workspaceId);
  const userId = userIdSchema.safeParse(record.userId);
  const deviceId = deviceIdSchema.safeParse(record.deviceId);
  const expiresAt = record.expiresAt;
  if (!workspaceId.success || !userId.success || !deviceId.success) {
    return undefined;
  }
  if (typeof expiresAt !== "string" || Number.isNaN(Date.parse(expiresAt))) {
    return undefined;
  }
  return {
    ticketId,
    workspaceId: workspaceId.data,
    userId: userId.data,
    deviceId: deviceId.data,
    expiresAt,
  };
};

/**
 * Verify a presented ticket.
 *
 * Every failure leaves through the one `rejected`: a string with no dot, one
 * with three segments, a payload that is not JSON, a signature that does not
 * match, a secret this server does not hold, and a ticket whose expiry has
 * arrived. The comparison is `timingSafeEqual` after a length guard, because
 * `timingSafeEqual` throws on unequal buffers and a length difference is not
 * a secret — both sides are 43 characters when the signature is well-formed.
 *
 * Expiry is checked here, on the injected clock, rather than trusted from the
 * payload: a signature proves who minted the ticket, not that its lifetime
 * has not run out.
 */
export const verifyRealtimeTicket = (input: {
  readonly ticket: string;
  readonly secret: string;
  readonly now: () => Date;
}): TicketVerification => {
  const ticket = input.ticket;
  if (typeof ticket !== "string" || ticket.length === 0 || ticket.length > MAX_TICKET_LENGTH) {
    return REJECTED;
  }
  const separator = ticket.indexOf(".");
  // Exactly one dot: two segments, both non-empty. `lastIndexOf` catches the
  // `a.b.c` shape a plain split would happily accept as a payload and a
  // signature with a dot in it.
  if (separator <= 0 || separator !== ticket.lastIndexOf(".")) {
    return REJECTED;
  }
  const payload = ticket.slice(0, separator);
  const signature = ticket.slice(separator + 1);
  const expected = Buffer.from(sign(payload, input.secret), "utf8");
  const given = Buffer.from(signature, "utf8");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return REJECTED;
  }
  const claims = parseClaims(payload);
  if (claims === undefined) {
    return REJECTED;
  }
  if (Date.parse(claims.expiresAt) <= input.now().getTime()) {
    return REJECTED;
  }
  return { status: "valid", claims };
};
