import type { MembershipPort, StoredDevice, StoredMembership, TokenPort } from "../ports.ts";

/**
 * The in-memory reference implementation of both ports.
 *
 * It is the executable statement of the port contract: every adapter is
 * measured against it, and the tests import it instead of re-declaring a
 * store of their own. `rotateDevice` is a compare-and-swap, exactly like
 * the Postgres adapter's, so a lost rotation is observable here too.
 */

/** The key a membership is addressed by; exported so tests can seed the map. */
export const membershipKey = (userId: string, workspaceId: string): string =>
  `${userId}:${workspaceId}`;

/** A `TokenPort` backed by one map, plus the state tests assert against. */
export type MemoryTokenPort = TokenPort & {
  /** Live records, keyed by device id. */
  readonly devices: Map<string, StoredDevice>;
  /** Every record `saveDevice` was handed, in order. */
  readonly saved: StoredDevice[];
};

/**
 * Creates the token port. Pass the membership map to have `removedAt`
 * projected onto reads, the way a joined Postgres query would.
 */
export const createMemoryTokenPort = (options?: {
  readonly memberships?: ReadonlyMap<string, StoredMembership>;
}): MemoryTokenPort => {
  const devices = new Map<string, StoredDevice>();
  const saved: StoredDevice[] = [];

  /** `removedAt` is read from the live membership, as a joined adapter would. */
  const project = (device: StoredDevice): StoredDevice => {
    // A user-scoped device has no membership to join against, so there is no
    // removal to project: it is never refused for a membership it never had.
    if (device.workspaceId === undefined) {
      return device;
    }
    const membership = options?.memberships?.get(membershipKey(device.userId, device.workspaceId));
    if (membership?.removedAt === undefined) {
      return device;
    }
    return { ...device, removedAt: membership.removedAt };
  };

  const findByHash = (matches: (device: StoredDevice) => boolean): StoredDevice | undefined => {
    for (const device of devices.values()) {
      if (matches(device)) {
        return project(device);
      }
    }
    return undefined;
  };

  return {
    devices,
    saved,
    saveDevice: async (device) => {
      saved.push(device);
      devices.set(device.deviceId, device);
    },
    findDeviceByAccessHash: async (hash) => findByHash((device) => device.tokenHash === hash),
    findDeviceByRefreshHash: async (hash) => findByHash((device) => device.refreshHash === hash),
    revokeDevice: async (deviceId, at) => {
      const device = devices.get(deviceId);
      if (device === undefined || device.revokedAt !== undefined) {
        return;
      }
      devices.set(deviceId, { ...device, revokedAt: at });
    },
    bindDevice: async (deviceId, binding) => {
      // The membership was established by whoever created or invited the user;
      // this only records the choice on the device row. An unknown device is a
      // no-op — there is no row to bind, and the caller's token would not have
      // authenticated in the first place.
      const current = devices.get(deviceId);
      if (current === undefined) {
        return;
      }
      devices.set(deviceId, { ...current, ...binding });
    },
    updateRoleForUser: async (userId, workspaceId, role) => {
      for (const [id, device] of devices) {
        if (device.userId === userId && device.workspaceId === workspaceId) {
          devices.set(id, { ...device, role });
        }
      }
    },
    rotateDevice: async (device, expected) => {
      const current = devices.get(device.deviceId);
      // The compare-and-swap: the row moves only while the refresh hash the
      // caller last saw is still the one on it, so exactly one of two
      // concurrent rotations can win.
      if (current === undefined || current.refreshHash !== expected.refreshHash) {
        return false;
      }
      devices.set(device.deviceId, device);
      return true;
    },
    listDevicesForUser: async (userId) =>
      [...devices.values()].filter((device) => device.userId === userId),
  };
};

/** A `MembershipPort` backed by one map, plus the map tests seed directly. */
export type MemoryMembershipPort = MembershipPort & {
  readonly memberships: Map<string, StoredMembership>;
};

export const createMemoryMembershipPort = (): MemoryMembershipPort => {
  const memberships = new Map<string, StoredMembership>();
  return {
    memberships,
    findMembership: async (userId, workspaceId) =>
      memberships.get(membershipKey(userId, workspaceId)),
    // Sorted by user id, the same order the Postgres adapter's `order by
    // user_id` produces, so a caller comparing two reads sees the same list.
    listOwners: async (workspaceId) =>
      [...memberships.values()]
        .filter(
          (entry) =>
            entry.workspaceId === workspaceId &&
            entry.role === "owner" &&
            entry.removedAt === undefined,
        )
        .map((entry) => entry.userId)
        .sort(),
    // Insertion order is creation order, so the map's own order is "oldest
    // first"; a removed row is not a member and is excluded here.
    listMemberships: async (workspaceId) =>
      [...memberships.values()].filter(
        (membership) =>
          membership.workspaceId === workspaceId && membership.removedAt === undefined,
      ),
  };
};
