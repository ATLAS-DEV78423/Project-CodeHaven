import type {
  AuditPort,
  InvitationPort,
  MembershipWritePort,
  RepositoryLinkPort,
  StoredAuditEvent,
  StoredInvitation,
  StoredMembership,
  StoredRepositoryLink,
} from "../ports.ts";
import { membershipKey } from "./memory.ts";

/**
 * The in-memory reference implementations of the invitation-side ports.
 *
 * They are the executable statement of those port contracts: every adapter
 * is measured against them, and the tests import them instead of
 * re-declaring stores of their own. `acceptInvitation` below is the
 * in-memory twin of the Postgres adapter's single guarded `update`: the
 * decide-and-increment runs as one synchronous step with no `await` between
 * the read and the write, so two concurrent accepts of one token cannot
 * interleave — the second observes the first's write.
 */

/** An `InvitationPort` backed by one map, plus the state tests assert against. */
export type MemoryInvitationPort = InvitationPort & {
  /** Live records, keyed by invitation id. */
  readonly invitations: Map<string, StoredInvitation>;
};

export const createMemoryInvitationPort = (): MemoryInvitationPort => {
  const invitations = new Map<string, StoredInvitation>();

  const findByTokenHash = (tokenHash: string): StoredInvitation | undefined => {
    for (const invitation of invitations.values()) {
      if (invitation.tokenHash === tokenHash) {
        return invitation;
      }
    }
    return undefined;
  };

  return {
    invitations,
    saveInvitation: async (invitation) => {
      invitations.set(invitation.invitationId, invitation);
    },
    listInvitations: async (workspaceId) =>
      [...invitations.values()].filter((invitation) => invitation.workspaceId === workspaceId),
    findByTokenHash: async (tokenHash) => findByTokenHash(tokenHash),
    acceptInvitation: async (tokenHash, at) => {
      const invitation = findByTokenHash(tokenHash);
      if (invitation === undefined) {
        return undefined;
      }
      // The atomic accept. Everything from here to the `set` runs without an
      // await, so no other accept can observe the row between the checks and
      // the increment: a double-submitted token spends exactly one use, and
      // `use_count <= max_uses` holds by construction. The four refusals —
      // unknown, revoked, expired, exhausted — return the same `undefined`.
      if (invitation.revokedAt !== undefined) {
        return undefined;
      }
      if (invitation.useCount >= invitation.maxUses) {
        return undefined;
      }
      if (Date.parse(invitation.expiresAt) <= Date.parse(at)) {
        return undefined;
      }
      const consumed: StoredInvitation = {
        ...invitation,
        useCount: invitation.useCount + 1,
        acceptedAt: at,
      };
      invitations.set(invitation.invitationId, consumed);
      return consumed;
    },
    revokeInvitation: async (workspaceId, invitationId, at) => {
      const invitation = invitations.get(invitationId);
      // The workspace is part of the identity: an invitation from another
      // workspace is not this workspace's to revoke, and the store answers
      // that the same way the Postgres tenant policy does.
      if (invitation === undefined || invitation.workspaceId !== workspaceId) {
        return;
      }
      if (invitation.revokedAt !== undefined) {
        return;
      }
      invitations.set(invitationId, { ...invitation, revokedAt: at });
    },
  };
};

/**
 * A `MembershipWritePort` over the membership map the read port already
 * uses, so a write is visible to the very next `findMembership`.
 */
export type MemoryMembershipWritePort = MembershipWritePort & {
  readonly memberships: Map<string, StoredMembership>;
};

export const createMemoryMembershipWritePort = (
  memberships: Map<string, StoredMembership>,
): MemoryMembershipWritePort => ({
  memberships,
  addMembership: async (membership) => {
    memberships.set(membershipKey(membership.userId, membership.workspaceId), membership);
  },
  removeMembership: async (userId, workspaceId, at) => {
    const key = membershipKey(userId, workspaceId);
    const current = memberships.get(key);
    if (current === undefined || current.removedAt !== undefined) {
      return;
    }
    memberships.set(key, { ...current, removedAt: at });
  },
  updateRole: async (userId, workspaceId, role) => {
    const key = membershipKey(userId, workspaceId);
    const current = memberships.get(key);
    // Only a live row moves. The route answers `not_found` for a removed or
    // unknown member, so silently doing nothing here is the same answer.
    if (current === undefined || current.removedAt !== undefined) {
      return;
    }
    memberships.set(key, { ...current, role });
  },
});

/** An `AuditPort` that appends to one array: append-only by construction. */
export type MemoryAuditPort = AuditPort & {
  /** Every recorded event, in order. */
  readonly events: StoredAuditEvent[];
};

export const createMemoryAuditPort = (): MemoryAuditPort => {
  const events: StoredAuditEvent[] = [];
  return {
    events,
    recordAuditEvent: async (event) => {
      events.push(event);
    },
  };
};

/** A `RepositoryLinkPort` backed by one map, keyed by workspace id. */
export type MemoryRepositoryLinkPort = RepositoryLinkPort & {
  readonly links: Map<string, StoredRepositoryLink>;
};

export const createMemoryRepositoryLinkPort = (): MemoryRepositoryLinkPort => {
  const links = new Map<string, StoredRepositoryLink>();
  return {
    links,
    findRepositoryLink: async (workspaceId) => links.get(workspaceId),
    // One map entry per workspace, so replacing the identity is an assignment —
    // the same "one identity, not a history of them" the Postgres adapter gets
    // from deleting the workspace's other rows.
    saveRepositoryLink: async (input) => {
      const link: StoredRepositoryLink = {
        workspaceId: input.workspaceId,
        remoteUrl: input.remoteUrl,
        defaultBranch: input.defaultBranch,
        confirmedBy: input.confirmedBy,
        confirmedAt: input.confirmedAt,
        ...(input.confirmedHead === null ? {} : { confirmedHead: input.confirmedHead }),
      };
      links.set(input.workspaceId, link);
      return link;
    },
  };
};
