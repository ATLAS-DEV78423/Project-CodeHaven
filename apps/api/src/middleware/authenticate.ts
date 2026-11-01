// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so node:http resolves.
/// <reference types="node" />
import type { IncomingMessage } from "node:http";
import type { AuthorizationActor } from "@codehaven/collaboration-domain";
import type { DeviceId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import type { TokenService } from "../auth/tokens.ts";
import { resolveLiveActor } from "../authorization.ts";
import { type ApiError, unauthorized } from "../errors.ts";
import type { MembershipPort, StoredDevice } from "../ports.ts";

/**
 * `deviceId` rides alongside the actor because sign-out addresses the caller's
 * own device, and `AuthorizationActor` (the domain's type) carries only the
 * membership facts.
 */
export type AuthenticationResult =
  | { readonly ok: true; readonly actor: AuthorizationActor; readonly deviceId: DeviceId }
  | { readonly ok: false; readonly response: ApiError };

/**
 * The token from `Authorization: Bearer <token>`, or `undefined`.
 *
 * The scheme is compared case-insensitively, as RFC 7235 requires. Everything
 * that is not exactly one space followed by a non-empty token is malformed;
 * the caller never learns which part failed.
 */
const bearerToken = (request: IncomingMessage): string | undefined => {
  const header = request.headers.authorization;
  if (typeof header !== "string") {
    return undefined;
  }
  const separator = header.indexOf(" ");
  if (separator <= 0) {
    return undefined;
  }
  if (header.slice(0, separator).toLowerCase() !== "bearer") {
    return undefined;
  }
  const token = header.slice(separator + 1).trim();
  return token.length === 0 ? undefined : token;
};

/**
 * The actor of a device that names no workspace.
 *
 * The casts are the seam the domain's actor type cannot express: a
 * user-scoped device has no `workspaceId` and no `role`, and the projection
 * carries `undefined` for both.
 */
const userScopedActor = (device: StoredDevice): AuthorizationActor => ({
  userId: device.userId,
  workspaceId: device.workspaceId as WorkspaceId,
  role: device.role as WorkspaceRole,
});

/**
 * The actor a device maps to, with the role read LIVE.
 *
 * A user-scoped device — one the first-party routes issue before the user has
 * chosen a workspace — carries no `workspaceId` and no `role`. The domain's
 * actor type cannot express "no workspace yet", so the absent fields are
 * projected as `undefined`, and that is precisely what makes the session fail
 * closed: `authorize` denies `cross_workspace` whenever `actor.workspaceId`
 * differs from the resource's, and an absent id differs from every id. No
 * route, and no new code, has to special-case a user-scoped session — every
 * workspace-scoped action is denied by the matrix itself.
 *
 * The cast is that seam and nothing else. It never invents a workspace: the
 * only values it can carry are a real one from the device row, or `undefined`.
 *
 * A workspace-scoped device's role is NOT the `role` stored on its row. That
 * column was written when the device was bound and never moves; reading it here
 * meant a member demoted afterwards kept their old permissions until they
 * signed in again. `resolveLiveActor` is the one implementation of "the role
 * this person holds now", and it is what the session, comment, memory and
 * presence services authorize with — a second copy here is how the two would
 * drift. A membership that is absent or removed resolves to `undefined`, which
 * the caller turns into the same `unauthorized` envelope as every other
 * unusable session: a removed member's next request fails closed instead of
 * operating on a role no row grants.
 */
const actorFor = async (
  device: StoredDevice,
  memberships: MembershipPort,
): Promise<AuthorizationActor | undefined> => {
  if (device.workspaceId === undefined) {
    return userScopedActor(device);
  }
  const actor = await resolveLiveActor(memberships, {
    actorUserId: device.userId,
    workspaceId: device.workspaceId,
  });
  if (actor === undefined || actor.removedAt !== undefined) {
    return undefined;
  }
  return actor;
};

/**
 * Turn a bearer token into an actor.
 *
 * Missing, malformed, unknown, expired, revoked and removed-membership tokens
 * all leave through the same door with the same envelope. There is no branch
 * that could accidentally explain itself.
 */
export const authenticate = async (
  request: IncomingMessage,
  options: {
    readonly tokens: TokenService;
    readonly memberships: MembershipPort;
  },
): Promise<AuthenticationResult> => {
  const token = bearerToken(request);
  if (token === undefined) {
    return { ok: false, response: unauthorized() };
  }
  const device = await options.tokens.verifyAccess(token);
  if (device === undefined) {
    return { ok: false, response: unauthorized() };
  }
  const actor = await actorFor(device, options.memberships);
  if (actor === undefined) {
    return { ok: false, response: unauthorized() };
  }
  return {
    ok: true,
    actor,
    deviceId: device.deviceId,
  };
};
