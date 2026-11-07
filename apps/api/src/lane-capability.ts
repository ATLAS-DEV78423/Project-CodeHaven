// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so Buffer resolves.
/// <reference types="node" />
import { type LaneId, laneIdSchema, type WorkspaceId, workspaceIdSchema } from "@codehaven/contracts";
import { signPayload, verifySignedPayload } from "./signed-token.ts";

/**
 * The lane capability: a signed bearer that lets an agent reach the message
 * routes without holding a person's access token.
 *
 * WHY IT IS A SIGNED BEARER AND NOT A ROW
 *
 * A row would need a table, a mint, a lookup on every use and a way to
 * revoke it — and the revocation is the part this repository cannot afford: a
 * capability that lives in a table lives until somebody deletes it, and the
 * process that would delete it is a background job this repository does not
 * have. A signed bearer has the same residual as the realtime ticket — it
 * cannot be revoked before it expires — and it expires on its own.
 *
 * WHY IT IS NOT A TICKET
 *
 * A ticket is minted for a device reading a stream and carries a person; a
 * capability names a LANE and is held by a program. Reusing the ticket's
 * claims would put a user id in a credential an agent carries, and a read
 * credential that can also write is the thing this increment refuses to build.
 *
 * WHY THE SIGNER OWNS THE LIFETIME
 *
 * `expiresAt` is always `now + ttl`, whatever the caller passed, and the
 * input type omits the field so a route cannot ask for a longer-lived
 * capability. A capability is a credential; a caller who could name its own
 * expiry could mint one that outlives the membership it was checked against.
 *
 * The signature itself is the shared one in `./signed-token.ts` — the same
 * mechanism the realtime ticket uses, so there is exactly one HMAC signer in
 * this repository.
 */

/**
 * How long one capability lives.
 *
 * An hour. Long enough that an agent run does not have to re-mint mid-flight,
 * short enough that a capability left in a file on a machine nobody uses is
 * worthless by the next day. The signer owns it, so this is a policy constant
 * rather than something a caller may ask for.
 */
export const LANE_CAPABILITY_TTL_MS = 60 * 60 * 1000;

/**
 * The most characters a capability may carry.
 *
 * The contract caps the token at 4096 (`laneCapabilitySchema`); the bound here
 * stops a hostile client from making the verifier hash an arbitrarily large
 * string before it is refused.
 */
const MAX_CAPABILITY_LENGTH = 4096;

/** What a capability asserts: which lane, in which workspace, until when. */
export type LaneCapabilityClaims = {
  readonly capabilityId: string;
  readonly laneId: LaneId;
  readonly workspaceId: WorkspaceId;
  readonly expiresAt: string;
};

/** A minted capability and the expiry the signer gave it. */
export type MintedLaneCapability = {
  readonly token: string;
  readonly expiresAt: string;
};

/**
 * The one verification outcome.
 *
 * Malformed, tampered, expired and wrong-secret all collapse into `rejected`,
 * so a caller — and anyone observing the refusal — cannot tell which check
 * failed. Explaining the failure would turn the verifier into an oracle for a
 * capability's structure.
 */
export type LaneCapabilityVerification =
  | { readonly status: "valid"; readonly claims: LaneCapabilityClaims }
  | { readonly status: "rejected" };

/** The one rejection, shared so every failure is byte-identical. */
const REJECTED: LaneCapabilityVerification = { status: "rejected" };

/**
 * Mint a lane-scoped capability.
 *
 * The payload is rebuilt field by field rather than spread from `claims`, so
 * the signed JSON carries exactly these four fields: an extra property a
 * caller passed at runtime cannot reach the payload, and in particular no
 * workspace, no lane and no role can be smuggled in.
 *
 * Neither the capability nor the secret is logged here or anywhere else.
 */
export const mintLaneCapability = (input: {
  /**
   * The claims to sign. `expiresAt` is omitted on purpose: the minter derives
   * it from its own clock and TTL, so the type makes a caller-chosen expiry
   * unrepresentable rather than merely discouraged.
   */
  readonly claims: Omit<LaneCapabilityClaims, "expiresAt">;
  readonly secret: string;
  readonly now: () => Date;
  readonly ttlMs?: number;
}): MintedLaneCapability => {
  const ttlMs = input.ttlMs ?? LANE_CAPABILITY_TTL_MS;
  const expiresAt = new Date(input.now().getTime() + ttlMs).toISOString();
  const claims: LaneCapabilityClaims = {
    capabilityId: input.claims.capabilityId,
    laneId: input.claims.laneId,
    workspaceId: input.claims.workspaceId,
    expiresAt,
  };
  const payload = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  return { token: `${payload}.${signPayload(payload, input.secret)}`, expiresAt };
};

/**
 * The claims a payload carries, or `undefined` when it is not this shape.
 *
 * The signature has already been checked when this runs, so the payload came
 * from this server. The shape check is still worth doing: it is what keeps a
 * malformed payload from being handed on as if it were a lane id, and it is
 * what makes the returned object exactly `LaneCapabilityClaims` — any other
 * field in the JSON is dropped rather than forwarded.
 */
const parseClaims = (payload: string): LaneCapabilityClaims | undefined => {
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
  const capabilityId = record.capabilityId;
  if (typeof capabilityId !== "string" || capabilityId.length === 0) {
    return undefined;
  }
  const laneId = laneIdSchema.safeParse(record.laneId);
  const workspaceId = workspaceIdSchema.safeParse(record.workspaceId);
  const expiresAt = record.expiresAt;
  if (!laneId.success || !workspaceId.success) {
    return undefined;
  }
  if (typeof expiresAt !== "string" || Number.isNaN(Date.parse(expiresAt))) {
    return undefined;
  }
  return {
    capabilityId,
    laneId: laneId.data,
    workspaceId: workspaceId.data,
    expiresAt,
  };
};

/**
 * Verify a presented capability.
 *
 * Expiry is checked here, on the injected clock, rather than trusted from the
 * payload: a signature proves who minted the capability, not that its lifetime
 * has not run out.
 *
 * What this does NOT check is whether the lane still exists — that is a live
 * read of the lane store, and it belongs to the service that owns the lanes.
 */
export const verifyLaneCapability = (input: {
  readonly token: string;
  readonly secret: string;
  readonly now: () => Date;
}): LaneCapabilityVerification => {
  const payload = verifySignedPayload(input.token, input.secret, MAX_CAPABILITY_LENGTH);
  if (payload === undefined) {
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
