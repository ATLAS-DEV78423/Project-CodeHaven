import type { DeviceId, UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import type { MembershipPort, TokenPort } from "../ports.ts";
import type { IssuedTokens, TokenService } from "./tokens.ts";

export type SignInInput = {
  readonly deviceId: DeviceId;
  readonly userId: UserId;
  readonly workspaceId: WorkspaceId;
  readonly role: WorkspaceRole;
};

/**
 * `not_found` covers both "no such workspace" and "not a member"; the caller
 * cannot tell which, and neither can an observer of the response.
 */
export type SignInResult =
  | { readonly ok: true; readonly issued: IssuedTokens }
  | { readonly ok: false; readonly reason: "not_found" | "forbidden" };

export type SessionService = {
  readonly signIn: (input: SignInInput) => Promise<SignInResult>;
  readonly signOut: (deviceId: DeviceId) => Promise<void>;
  readonly revokeAllForUser: (userId: UserId) => Promise<void>;
};

/**
 * Device sessions.
 *
 * A device is bound to one user and one workspace at sign-in, and every
 * operation here addresses devices individually: signing out is a property of
 * the device, never of the user. That is what keeps a second device of the
 * same user alive when the first one signs out.
 */
export const createSessionService = (options: {
  readonly devices: TokenPort;
  readonly memberships: MembershipPort;
  readonly tokens: TokenService;
  readonly now: () => Date;
}): SessionService => {
  const { devices, memberships, tokens, now } = options;

  const signIn: SessionService["signIn"] = async (input) => {
    const membership = await memberships.findMembership(input.userId, input.workspaceId);
    if (membership === undefined || membership.removedAt !== undefined) {
      return { ok: false, reason: "not_found" };
    }
    // The membership, not the request body, is authoritative. A caller that
    // claims a role it does not hold is refused rather than silently demoted,
    // so a stale client notices instead of operating on the wrong permissions.
    if (membership.role !== input.role) {
      return { ok: false, reason: "forbidden" };
    }
    const issued = await tokens.issue({
      deviceId: input.deviceId,
      userId: membership.userId,
      workspaceId: membership.workspaceId,
      role: membership.role,
    });
    return { ok: true, issued };
  };

  const signOut: SessionService["signOut"] = async (deviceId) => {
    await tokens.revokeDevice(deviceId);
  };

  const revokeAllForUser: SessionService["revokeAllForUser"] = async (userId) => {
    const at = now().toISOString();
    const owned = await devices.listDevicesForUser(userId);
    await Promise.all(
      owned
        .filter((device) => device.revokedAt === undefined)
        .map((device) => devices.revokeDevice(device.deviceId, at)),
    );
  };

  return { signIn, signOut, revokeAllForUser };
};
