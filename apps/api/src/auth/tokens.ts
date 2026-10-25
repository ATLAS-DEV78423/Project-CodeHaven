// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so node:crypto resolves.
/// <reference types="node" />
import { createHash, randomBytes } from "node:crypto";
import type { DeviceId, UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import type { StoredDevice, TokenPort } from "../ports.ts";

/** Access tokens are short-lived: a stolen one ages out within the quarter hour. */
export const ACCESS_TOKEN_TTL_MS = 15 * 60 * 1000;

/** Refresh tokens are the long half of the pair, and are single use. */
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** 32 bytes, base64url: 43 characters, 256 bits of entropy. */
const TOKEN_BYTES = 32;

/** Anything longer than this is not a token this server ever minted. */
const MAX_TOKEN_LENGTH = 512;

/** A freshly minted pair and the record that backs it. */
export type IssuedTokens = {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly accessExpiresAt: string;
  readonly refreshExpiresAt: string;
  readonly device: StoredDevice;
};

export type TokenService = {
  /**
   * Mint a pair for a device. `workspaceId` and `role` are absent on a
   * user-scoped device — one issued by the cloud callback before the user has
   * chosen a workspace. The device then fails closed on every workspace-scoped
   * action until `select` binds it.
   */
  readonly issue: (input: {
    readonly deviceId: DeviceId;
    readonly userId: UserId;
    readonly workspaceId?: WorkspaceId;
    readonly role?: WorkspaceRole;
  }) => Promise<IssuedTokens>;
  readonly verifyAccess: (token: string) => Promise<StoredDevice | undefined>;
  readonly refresh: (refreshToken: string) => Promise<IssuedTokens | undefined>;
  readonly revokeDevice: (deviceId: DeviceId) => Promise<void>;
};

/** The only form of a token that is ever persisted. */
const hashToken = (token: string): string =>
  createHash("sha256").update(token, "utf8").digest("hex");

const mintToken = (): string => randomBytes(TOKEN_BYTES).toString("base64url");

const isWellFormed = (token: unknown): token is string =>
  typeof token === "string" && token.length > 0 && token.length <= MAX_TOKEN_LENGTH;

/** A token is dead once its expiry is reached; `now` and expiry share a clock. */
const isExpired = (expiresAt: string, nowMs: number): boolean => Date.parse(expiresAt) <= nowMs;

/**
 * Revoked and removed are different causes with the same effect here.
 *
 * Callers must not be able to tell them apart, so both collapse into one
 * predicate and one `undefined`.
 */
const isInactive = (device: StoredDevice): boolean =>
  device.revokedAt !== undefined || device.removedAt !== undefined;

/**
 * Opaque token issuance, verification and rotation.
 *
 * Tokens are random bytes, never JWTs: there is no signature to verify and no
 * claim to trust, only a hash the store either knows or does not. The raw
 * value is returned once, from `issue` or `refresh`, and never appears in a
 * record, a log line, or an error.
 */
export const createTokenService = (options: {
  readonly port: TokenPort;
  readonly now: () => Date;
  readonly accessTtlMs?: number;
  readonly refreshTtlMs?: number;
}): TokenService => {
  const { port, now } = options;
  const accessTtlMs = options.accessTtlMs ?? ACCESS_TOKEN_TTL_MS;
  const refreshTtlMs = options.refreshTtlMs ?? REFRESH_TOKEN_TTL_MS;

  const issue: TokenService["issue"] = async (input) => {
    const accessToken = mintToken();
    const refreshToken = mintToken();
    const issuedAt = now().getTime();
    const device: StoredDevice = {
      deviceId: input.deviceId,
      userId: input.userId,
      ...(input.workspaceId === undefined ? {} : { workspaceId: input.workspaceId }),
      ...(input.role === undefined ? {} : { role: input.role }),
      tokenHash: hashToken(accessToken),
      refreshHash: hashToken(refreshToken),
      accessExpiresAt: new Date(issuedAt + accessTtlMs).toISOString(),
      refreshExpiresAt: new Date(issuedAt + refreshTtlMs).toISOString(),
    };
    await port.saveDevice(device);
    return {
      accessToken,
      refreshToken,
      accessExpiresAt: device.accessExpiresAt,
      refreshExpiresAt: device.refreshExpiresAt,
      device,
    };
  };

  const verifyAccess: TokenService["verifyAccess"] = async (token) => {
    if (!isWellFormed(token)) {
      return undefined;
    }
    const device = await port.findDeviceByAccessHash(hashToken(token));
    if (device === undefined || isInactive(device)) {
      return undefined;
    }
    if (isExpired(device.accessExpiresAt, now().getTime())) {
      return undefined;
    }
    return device;
  };

  const refresh: TokenService["refresh"] = async (refreshToken) => {
    if (!isWellFormed(refreshToken)) {
      return undefined;
    }
    const current = await port.findDeviceByRefreshHash(hashToken(refreshToken));
    if (current === undefined || isInactive(current)) {
      return undefined;
    }
    const issuedAt = now().getTime();
    if (isExpired(current.refreshExpiresAt, issuedAt)) {
      return undefined;
    }

    // The device id survives rotation; the hashes and expiries do not.
    const accessToken = mintToken();
    const nextRefreshToken = mintToken();
    const rotated: StoredDevice = {
      ...current,
      tokenHash: hashToken(accessToken),
      refreshHash: hashToken(nextRefreshToken),
      accessExpiresAt: new Date(issuedAt + accessTtlMs).toISOString(),
      refreshExpiresAt: new Date(issuedAt + refreshTtlMs).toISOString(),
    };
    // The rotation is a compare-and-swap on the refresh hash the caller
    // presented. `false` means that token was already spent — another
    // refresh rotated the row first — and minting a second pair from it
    // would defeat single-use rotation, so the refresh fails and the
    // caller retries with the newer token they already hold.
    const rotatedOk = await port.rotateDevice(rotated, { refreshHash: current.refreshHash });
    if (!rotatedOk) {
      return undefined;
    }
    return {
      accessToken,
      refreshToken: nextRefreshToken,
      accessExpiresAt: rotated.accessExpiresAt,
      refreshExpiresAt: rotated.refreshExpiresAt,
      device: rotated,
    };
  };

  const revokeDevice: TokenService["revokeDevice"] = async (deviceId) => {
    await port.revokeDevice(deviceId, now().toISOString());
  };

  return { issue, verifyAccess, refresh, revokeDevice };
};
