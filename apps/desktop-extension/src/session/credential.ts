import type { ApiSession } from "./api-client.ts";

/**
 * The device session the editor holds, and where it lives.
 *
 * WHY SECRET STORAGE AND NOT SETTINGS
 *
 * A settings file is a file: it syncs, it is committed by accident, it is readable
 * by anything running as the user, and it shows up in a support bundle. The access
 * and refresh tokens belong in the OS keychain, which is what the editor's secret
 * storage is. The seam below is three methods wide so the shell stays testable and
 * the keychain stays out of the tests.
 *
 * WHY THE WHOLE SESSION AND NOT JUST THE TOKEN
 *
 * The access token expires; the refresh token is what makes the next launch silent.
 * Storing only the access token would make every restart a sign-in, and storing the
 * tokens without their expiry would make the client guess when to refresh — so the
 * session is stored whole, and `needsRefresh` is a function of it.
 *
 * A STORED SESSION THAT CANNOT BE READ IS DELETED
 *
 * The format is this build's. A blob written by a build that spelled a field
 * differently is not a credential this build can use, and leaving it means every
 * activation reads garbage and reports a failure that is not the user's. Reading
 * therefore cleans up after itself.
 */

/** The keychain operations the store needs. `vscode.SecretStorage` satisfies it. */
export type SecretStore = {
  readonly get: (key: string) => Promise<string | undefined>;
  readonly store: (key: string, value: string) => Promise<void>;
  readonly delete: (key: string) => Promise<void>;
};

export type CredentialStore = {
  /** The stored session, or `undefined` when there is none this build can use. */
  readonly read: () => Promise<ApiSession | undefined>;
  readonly write: (session: ApiSession) => Promise<void>;
  /** Forget the session. Idempotent: clearing nothing is not an error. */
  readonly clear: () => Promise<void>;
};

/** The keychain entry. Namespaced by product so another extension cannot collide. */
export const CREDENTIAL_KEY = "codehaven.deviceSession";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const ROLES: readonly string[] = ["owner", "editor", "commenter", "viewer"];

/**
 * A stored session, read strictly.
 *
 * `workspaceId` and `role` may be `null` — that is the state before a workspace is
 * selected — and are required to be present as either a value or `null`, so a
 * truncated blob is not mistaken for an unselected one.
 */
const parseStored = (value: unknown): ApiSession | undefined => {
  if (!isObject(value)) {
    return undefined;
  }
  const deviceId = asString(value.deviceId);
  const userId = asString(value.userId);
  const accessToken = asString(value.accessToken);
  const refreshToken = asString(value.refreshToken);
  const accessExpiresAt = asString(value.accessExpiresAt);
  const refreshExpiresAt = asString(value.refreshExpiresAt);
  if (
    deviceId === undefined ||
    userId === undefined ||
    accessToken === undefined ||
    refreshToken === undefined ||
    accessExpiresAt === undefined ||
    refreshExpiresAt === undefined
  ) {
    return undefined;
  }

  const workspaceId = value.workspaceId === null ? null : asString(value.workspaceId);
  const role =
    value.role === null
      ? null
      : typeof value.role === "string" && ROLES.includes(value.role)
        ? (value.role as ApiSession["role"])
        : undefined;
  if (workspaceId === undefined || role === undefined) {
    return undefined;
  }

  return {
    deviceId,
    userId,
    workspaceId,
    role,
    accessToken,
    refreshToken,
    accessExpiresAt,
    refreshExpiresAt,
  };
};

export const createCredentialStore = (secrets: SecretStore): CredentialStore => ({
  read: async () => {
    const raw = await secrets.get(CREDENTIAL_KEY);
    if (raw === undefined) {
      return undefined;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      await secrets.delete(CREDENTIAL_KEY);
      return undefined;
    }
    const session = parseStored(parsed);
    if (session === undefined) {
      await secrets.delete(CREDENTIAL_KEY);
      return undefined;
    }
    return session;
  },

  write: async (session) => {
    await secrets.store(CREDENTIAL_KEY, JSON.stringify(session));
  },

  clear: async () => {
    await secrets.delete(CREDENTIAL_KEY);
  },
});

/**
 * Whether the access token should be refreshed before it is used.
 *
 * A skew of a minute, because a token that expires while a request is in flight is
 * a request that fails for a reason the user cannot see. The refresh token's own
 * expiry is the hard floor: once it has passed there is nothing to refresh, and the
 * session is over however fresh the access token looks.
 */
export const needsRefresh = (session: ApiSession, at: Date, skewMs = 60_000): boolean => {
  const accessExpiry = Date.parse(session.accessExpiresAt);
  const refreshExpiry = Date.parse(session.refreshExpiresAt);
  if (Number.isNaN(accessExpiry) || Number.isNaN(refreshExpiry)) {
    // An unreadable expiry is treated as expired: a credential this build cannot
    // reason about is not one it should present as valid.
    return true;
  }
  if (at.getTime() >= refreshExpiry) {
    return true;
  }
  return at.getTime() + skewMs >= accessExpiry;
};

/** Whether the session is past its refresh expiry and must be discarded. */
export const isExpired = (session: ApiSession, at: Date): boolean => {
  const refreshExpiry = Date.parse(session.refreshExpiresAt);
  return Number.isNaN(refreshExpiry) || at.getTime() >= refreshExpiry;
};
