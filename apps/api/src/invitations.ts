// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so node:crypto resolves.
/// <reference types="node" />
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import type {
  InvitationId,
  InvitationPort,
  MembershipWritePort,
  RepositoryLinkPort,
  StoredInvitation,
} from "./ports.ts";

/** 32 bytes, base64url: 43 characters, 256 bits of entropy. */
const TOKEN_BYTES = 32;

/** Anything longer than this is not a token this server ever minted. */
const MAX_TOKEN_LENGTH = 512;

/** The only form of a token that is ever persisted. */
const hashToken = (token: string): string =>
  createHash("sha256").update(token, "utf8").digest("hex");

const mintToken = (): string => randomBytes(TOKEN_BYTES).toString("base64url");

const isWellFormed = (token: unknown): token is string =>
  typeof token === "string" && token.length > 0 && token.length <= MAX_TOKEN_LENGTH;

/**
 * Whether the invite can still be spent.
 *
 * Revoked, exhausted and expired are three predicates with one answer. The
 * preview route uses this to decide whether to describe the invite at all;
 * `acceptInvitation` re-decides it atomically inside the adapter.
 */
const isUsable = (invitation: StoredInvitation, nowMs: number): boolean =>
  invitation.revokedAt === undefined &&
  invitation.useCount < invitation.maxUses &&
  Date.parse(invitation.expiresAt) > nowMs;

/** What a mint returns: the raw token travels once, and only here. */
export type CreatedInvitation = {
  readonly invitationId: InvitationId;
  /** The raw token. Returned once, from create or regenerate; never stored. */
  readonly token: string;
  readonly role: WorkspaceRole;
  readonly expiresAt: string;
  readonly maxUses: number;
};

export type CreateInvitationInput = {
  readonly workspaceId: WorkspaceId;
  readonly createdBy: UserId;
  readonly role: WorkspaceRole;
  readonly expiresAt: string;
  readonly maxUses: number;
};

export type CreateInvitationResult =
  | { readonly ok: true; readonly invitation: CreatedInvitation }
  | { readonly ok: false; readonly reason: "invalid_expiry" | "invalid_max_uses" };

/** What the acceptor is shown before accepting: identity, never capability. */
export type InvitationPreview = {
  readonly workspaceId: WorkspaceId;
  readonly createdBy: UserId;
  readonly role: WorkspaceRole;
  readonly expiresAt: string;
  readonly repository?: { readonly remoteUrl: string; readonly defaultBranch: string };
};

export type AcceptInvitationResult =
  | { readonly ok: false }
  | { readonly ok: true; readonly invitation: StoredInvitation };

export type RegenerateInvitationInput = {
  readonly workspaceId: WorkspaceId;
  readonly invitationId: InvitationId;
  /** The owner performing the regeneration; they own the replacement. */
  readonly actor: UserId;
};

export type RegenerateInvitationResult =
  | { readonly ok: true; readonly invitation: CreatedInvitation }
  | { readonly ok: false; readonly reason: "not_found" | "invalid_expiry" | "invalid_max_uses" };

export type InvitationService = {
  readonly create: (input: CreateInvitationInput) => Promise<CreateInvitationResult>;
  readonly preview: (token: string) => Promise<InvitationPreview | undefined>;
  readonly accept: (token: string, userId: UserId) => Promise<AcceptInvitationResult>;
  readonly revoke: (workspaceId: WorkspaceId, invitationId: InvitationId) => Promise<boolean>;
  readonly regenerate: (input: RegenerateInvitationInput) => Promise<RegenerateInvitationResult>;
};

export type InvitationServiceOptions = {
  readonly invitations: InvitationPort;
  readonly memberships: MembershipWritePort;
  readonly repositoryLinks: RepositoryLinkPort;
  readonly now: () => Date;
  readonly nextId?: () => string;
};

/**
 * Invitations: mint, hash, a few predicates, one atomic accept.
 *
 * The service never reads `useCount` to decide an acceptance — that decision
 * and the increment are one indivisible step inside `InvitationPort`, so a
 * double-submitted token burns exactly one use. Everything else here is
 * hashing and predicates.
 *
 * The raw token is minted, hashed, stored as the hash, and returned once. It
 * is never an argument to a logger, an audit event, or an error: the only
 * string that leaves `create` or `regenerate` with it is the response the
 * route builds.
 */
export const createInvitationService = (options: InvitationServiceOptions): InvitationService => {
  const { invitations, memberships, repositoryLinks, now } = options;
  const nextId = options.nextId ?? ((): string => randomUUID());

  const create: InvitationService["create"] = async (input) => {
    if (!Number.isInteger(input.maxUses) || input.maxUses < 1) {
      return { ok: false, reason: "invalid_max_uses" };
    }
    const expiresMs = Date.parse(input.expiresAt);
    if (Number.isNaN(expiresMs) || expiresMs <= now().getTime()) {
      return { ok: false, reason: "invalid_expiry" };
    }
    const rawToken = mintToken();
    const invitationId = nextId() as InvitationId;
    const stored: StoredInvitation = {
      invitationId,
      workspaceId: input.workspaceId,
      createdBy: input.createdBy,
      role: input.role,
      tokenHash: hashToken(rawToken),
      expiresAt: input.expiresAt,
      maxUses: input.maxUses,
      useCount: 0,
    };
    await invitations.saveInvitation(stored);
    return {
      ok: true,
      invitation: {
        invitationId,
        token: rawToken,
        role: input.role,
        expiresAt: input.expiresAt,
        maxUses: input.maxUses,
      },
    };
  };

  const preview: InvitationService["preview"] = async (token) => {
    if (!isWellFormed(token)) {
      return undefined;
    }
    const stored = await invitations.findByTokenHash(hashToken(token));
    // An unusable invite is described as no invite at all: revoked, expired
    // and exhausted previews are indistinguishable from an unknown token.
    if (stored === undefined || !isUsable(stored, now().getTime())) {
      return undefined;
    }
    const repository = await repositoryLinks.findRepositoryLink(stored.workspaceId);
    return {
      workspaceId: stored.workspaceId,
      createdBy: stored.createdBy,
      role: stored.role,
      expiresAt: stored.expiresAt,
      ...(repository === undefined
        ? {}
        : {
            repository: {
              remoteUrl: repository.remoteUrl,
              defaultBranch: repository.defaultBranch,
            },
          }),
    };
  };

  const accept: InvitationService["accept"] = async (token, userId) => {
    if (!isWellFormed(token)) {
      return { ok: false };
    }
    // The atomic step: the adapter decides and increments as one statement.
    // `undefined` means unknown, expired, revoked or exhausted, and the
    // caller must not learn which.
    const consumed = await invitations.acceptInvitation(hashToken(token), now().toISOString());
    if (consumed === undefined) {
      return { ok: false };
    }
    // The invited role, from the consumed invitation — never from the caller.
    await memberships.addMembership({
      userId,
      workspaceId: consumed.workspaceId,
      role: consumed.role,
    });
    return { ok: true, invitation: consumed };
  };

  const revoke: InvitationService["revoke"] = async (workspaceId, invitationId) => {
    // The workspace list is the ownership check: an id from another
    // workspace is not in it, so cross-workspace revocation is a `not_found`
    // rather than a confirmation that something exists elsewhere.
    const owned = await invitations.listInvitations(workspaceId);
    if (!owned.some((invitation) => invitation.invitationId === invitationId)) {
      return false;
    }
    await invitations.revokeInvitation(workspaceId, invitationId, now().toISOString());
    return true;
  };

  const regenerate: InvitationService["regenerate"] = async (input) => {
    const owned = await invitations.listInvitations(input.workspaceId);
    const existing = owned.find((invitation) => invitation.invitationId === input.invitationId);
    if (existing === undefined) {
      return { ok: false, reason: "not_found" };
    }
    // The old token dies first; the replacement reuses the invitation's
    // scope. An expiry that has already passed cannot be regenerated — the
    // mint refuses it — so a stale invite is replaced by a fresh one, not
    // resurrected.
    await invitations.revokeInvitation(
      input.workspaceId,
      existing.invitationId,
      now().toISOString(),
    );
    return create({
      workspaceId: input.workspaceId,
      createdBy: input.actor,
      role: existing.role,
      expiresAt: existing.expiresAt,
      maxUses: existing.maxUses,
    });
  };

  return { create, preview, accept, revoke, regenerate };
};
