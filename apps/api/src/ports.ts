import type {
  AgentCapabilities,
  CommentAnchor,
  CommentId,
  DeviceId,
  EventId,
  LaneEventConflict,
  LaneEventEnvelope,
  LaneEventRecord,
  LaneId,
  LaneWorktreeMetadata,
  MemoryEvent,
  MemoryItem,
  MessageRecipient,
  MessageSender,
  MessageStatus,
  NotificationId,
  NotificationKind,
  PlanStepId,
  PresenceLease,
  ProviderId,
  SessionId,
  SnapshotConflict,
  SnapshotId,
  SnapshotMetadata,
  UserId,
  WorkspaceId,
  WorkspaceRole,
} from "@codehaven/contracts";
import type { EmailDeliveryPort } from "./credentials/email.ts";
import type { IssuedOtp, OtpOutcome, OtpPurpose } from "./credentials/otp.ts";

export type { EmailDeliveryPort, OutgoingEmail } from "./credentials/email.ts";

/**
 * One device session, shaped like the `devices` row it will become.
 *
 * `tokenHash` and `refreshHash` are sha256 hex digests. The raw tokens exist
 * only in the response that issued them; nothing here can reproduce them.
 *
 * `workspaceId` and `role` are absent on a user-scoped device — one issued by
 * the cloud callback before the user has chosen a workspace. Creating a
 * workspace requires a session, so a device that had to name a workspace at
 * birth could never bootstrap one. A user-scoped device fails closed on every
 * workspace-scoped action: `authorize` denies `cross_workspace` whenever the
 * actor's workspace id differs from the resource's, and an absent id differs
 * from every id. `select` is what binds it afterwards.
 *
 * `removedAt` is the membership's removal time, not a device column: the
 * `devices` table has no such column, so an adapter reads it from `memberships`
 * by the device's `(user_id, workspace_id)`. A device whose membership has been
 * removed is refused even if its token has not expired.
 *
 * That read is a SECOND lookup, and it has to be. `devices` carries no policy —
 * a device authenticates before any workspace is known — but `memberships` is
 * policed, so a join issued outside a tenant context returns `null` and the
 * removal time silently disappears. The Postgres adapter reads the device, then
 * reads its membership under `codehaven.user_id` (`memberships_self_read`,
 * migration 0007). One statement was the design; it was wrong, and an adapter
 * that keeps the join is an adapter whose `removedAt` is always absent — which
 * means a removed member's token keeps working until it expires.
 */
export type StoredDevice = {
  readonly deviceId: DeviceId;
  readonly userId: UserId;
  readonly workspaceId?: WorkspaceId;
  readonly role?: WorkspaceRole;
  readonly tokenHash: string;
  readonly refreshHash: string;
  readonly accessExpiresAt: string;
  readonly refreshExpiresAt: string;
  readonly revokedAt?: string;
  readonly removedAt?: string;
};

/** The membership facts sign-in and membership removal need. */
export type StoredMembership = {
  readonly userId: UserId;
  readonly workspaceId: WorkspaceId;
  readonly role: WorkspaceRole;
  readonly removedAt?: string;
  /** When the row was created, when the store knows. The members list shows it. */
  readonly createdAt?: string;
};

/**
 * Device persistence.
 *
 * Every method maps to a small number of statements a Postgres adapter can run
 * against `devices` — one, except the two hash lookups, which need a second to
 * read the membership's `removed_at` under a tenant context (see above):
 *
 * - `saveDevice` is an upsert keyed by `deviceId`.
 * - `rotateDevice` is a compare-and-swap keyed by `deviceId` *and* the
 *   refresh hash the caller last saw. It resolves to `true` when the row
 *   was rotated and `false` when the presented refresh hash is no longer
 *   on the row — someone else rotated it first. That is what keeps
 *   rotation single-use: two concurrent refreshes presenting the same
 *   refresh token cannot both succeed, so one refresh token can never
 *   mint two valid pairs.
 * - `findDeviceBy*Hash` are indexed equality lookups.
 * - `revokeDevice` is `update ... where id = $1 and revoked_at is null`, so
 *   repeating it changes nothing.
 * - `bindDevice` is `update devices set workspace_id = $1, role = $2 where
 *   id = $3`: what `POST /v1/workspaces/:id/select` runs once the caller has
 *   chosen a workspace. The membership was already established by whoever
 *   created or invited the user; this only records the choice on the device.
 * - `listDevicesForUser` is `where user_id = $1`; it exists for
 *   `revokeAllForUser`, the membership-removal path.
 */
export type TokenPort = {
  readonly saveDevice: (device: StoredDevice) => Promise<void>;
  readonly findDeviceByAccessHash: (hash: string) => Promise<StoredDevice | undefined>;
  readonly findDeviceByRefreshHash: (hash: string) => Promise<StoredDevice | undefined>;
  readonly revokeDevice: (deviceId: DeviceId, at: string) => Promise<void>;
  /** Bind a user-scoped device to a workspace and the role its membership carries. */
  readonly bindDevice: (
    deviceId: DeviceId,
    binding: { readonly workspaceId: WorkspaceId; readonly role: WorkspaceRole },
  ) => Promise<void>;
  /**
   * Rewrite the role snapshot on every device this user holds in one workspace.
   *
   * `authenticate` builds the actor from the device row, so a role change that
   * did not touch these rows would leave a demoted member with their old
   * permissions until they signed in again — the defect the role-change route
   * would otherwise make real.
   */
  readonly updateRoleForUser: (
    userId: UserId,
    workspaceId: WorkspaceId,
    role: WorkspaceRole,
  ) => Promise<void>;
  /**
   * Replace the device's token pair, but only if the row still carries the
   * refresh hash the caller presented. `false` means the presented refresh
   * token was already spent by an earlier rotation.
   */
  readonly rotateDevice: (
    device: StoredDevice,
    expected: { readonly refreshHash: string },
  ) => Promise<boolean>;
  readonly listDevicesForUser: (userId: UserId) => Promise<readonly StoredDevice[]>;
};

/**
 * Membership persistence, read-only in this slice.
 *
 * Sign-in is the one place a workspace is named, so this is the one place a
 * caller can learn whether it exists. A missing membership and an unknown
 * workspace both come back as `undefined`, which is what keeps them
 * indistinguishable.
 */
export type MembershipPort = {
  readonly findMembership: (
    userId: UserId,
    workspaceId: WorkspaceId,
  ) => Promise<StoredMembership | undefined>;
  /**
   * The live owners of one workspace.
   *
   * Owners, not members: `memory.approve` is owner-only
   * (`packages/collaboration-domain/src/identity/memory-policy.ts`), so an
   * owner is the only person a proposal can be addressed to. Asking for "all
   * members" would return people who cannot act, and a notification nobody can
   * act on is noise that teaches a person to ignore the list.
   *
   * `removed_at is null` is the whole point of a separate read. A removed
   * member's row stays for audit, and a drain that counted it would notify
   * someone who has no access to the memory it names.
   */
  readonly listOwners: (workspaceId: WorkspaceId) => Promise<readonly UserId[]>;
  /**
   * Every live membership in one workspace, oldest first.
   *
   * A removed row is not a member, so it is excluded here rather than filtered
   * by the route: two places that decide who is a member is one too many.
   */
  readonly listMemberships: (workspaceId: WorkspaceId) => Promise<readonly StoredMembership[]>;
};

/**
 * Membership persistence, the write half.
 *
 * `addMembership` is what accepting an invitation does; `removeMembership`
 * is what member removal does. Neither returns whether a row moved: the
 * routes consult `MembershipPort` first and answer `not_found` when there is
 * no live membership, so a removal of a stranger and a removal of an
 * already-removed member leave through the same door.
 */
export type MembershipWritePort = {
  readonly addMembership: (membership: StoredMembership) => Promise<void>;
  readonly removeMembership: (
    userId: UserId,
    workspaceId: WorkspaceId,
    at: string,
  ) => Promise<void>;
  /**
   * Change one live membership's role.
   *
   * Only a live row moves: a removed member has no role to change, and the route
   * answers `not_found` for one, so this deliberately does not resurrect a row.
   */
  readonly updateRole: (
    userId: UserId,
    workspaceId: WorkspaceId,
    role: WorkspaceRole,
  ) => Promise<void>;
};

/**
 * A local user, as the account and the session need to see one.
 *
 * The user row is ours. Identity is proved by a credential we verify — an email
 * address plus a password, or a one-time code sent to that address — and never
 * by a client-supplied id. `displayName` is the one profile field the API
 * carries, and it is optional because a registration may omit it.
 */
export type StoredUser = {
  readonly userId: UserId;
  readonly displayName?: string;
  readonly createdAt: string;
};

/**
 * One workspace, shaped like the `workspaces` row it will become.
 *
 * `ownerUserId` is the single owner the table names — there is exactly one,
 * which is why a membership may never carry `owner` (see the member route).
 * `archivedAt` mirrors the nullable `archived_at` column; the bootstrap slice
 * never sets it.
 */
export type StoredWorkspace = {
  readonly workspaceId: WorkspaceId;
  readonly name: string;
  readonly ownerUserId: UserId;
  readonly archivedAt?: string;
};

/**
 * One workspace as a member sees it: identity, label and their role in it.
 *
 * This is the projection `GET /v1/workspaces` and `GET /v1/me` return, so it
 * carries the three facts a client needs to render a workspace switcher and
 * nothing else — no owner, no archive state.
 */
export type WorkspaceSummary = {
  readonly workspaceId: WorkspaceId;
  readonly name: string;
  readonly role: WorkspaceRole;
};

/**
 * Workspace persistence.
 *
 * `createWorkspace` is the insert the bootstrap route performs — the caller
 * supplies a fresh uuid, so a collision is not a case the adapter must answer.
 * `findWorkspace` is the one indexed equality lookup, and it is what lets the
 * member route refuse an absent workspace with `not_found` while leaving a
 * non-member's identical request as `forbidden` (authorize runs first).
 * `listWorkspacesForUser` is the membership join — `workspaces` inner-joined to
 * a live `memberships` row for the user — which is what the workspace list and
 * `GET /v1/me` read. A removed membership is not in the list, so a removed
 * member's switcher loses the workspace the moment the membership dies.
 */
export type WorkspacePort = {
  readonly createWorkspace: (workspace: StoredWorkspace) => Promise<void>;
  readonly findWorkspace: (workspaceId: WorkspaceId) => Promise<StoredWorkspace | undefined>;
  readonly listWorkspacesForUser: (userId: UserId) => Promise<readonly WorkspaceSummary[]>;
};

/** An invitation id, branded so it cannot be swapped for a device or user id. */
export type InvitationId = string & { readonly __brand: "InvitationId" };

/**
 * One invitation, shaped like the `invitations` row it will become.
 *
 * `tokenHash` is a sha256 hex digest. The raw token exists only in the
 * response that issued it; nothing here can reproduce it, and no log, audit
 * event or error may carry it.
 *
 * `useCount <= maxUses` is a table constraint, so the adapter — not the
 * service — is the only place that can move the count.
 */
export type StoredInvitation = {
  readonly invitationId: InvitationId;
  readonly workspaceId: WorkspaceId;
  readonly createdBy: UserId;
  readonly role: WorkspaceRole;
  readonly tokenHash: string;
  readonly expiresAt: string;
  readonly maxUses: number;
  readonly useCount: number;
  readonly revokedAt?: string;
  readonly acceptedAt?: string;
};

/**
 * Invitation persistence.
 *
 * Every method maps to one statement a Postgres adapter can run against
 * `invitations` without a transaction or a second lookup:
 *
 * - `saveInvitation` is an insert keyed by `invitationId`.
 * - `listInvitations` is `where workspace_id = $1`, which is also how the
 *   revoke and regenerate routes learn whether an id belongs to the actor's
 *   workspace: an id from another workspace simply is not in the list.
 * - `findByTokenHash` is an indexed equality lookup on the unique
 *   `token_hash`; it backs the preview route only.
 * - `revokeInvitation` is `update ... where id = $1 and revoked_at is null`,
 *   so repeating it changes nothing.
 *
 * `revokeInvitation` takes the workspace id as well as the invitation id
 * because the invitation table is workspace-scoped at the store. The service
 * has already proved the id belongs to that workspace by finding it in
 * `listInvitations`; the adapter needs the id to establish the tenant context,
 * and without one the update would match no rows — a revocation that reports
 * success and changes nothing.
 *
 * `acceptInvitation` is the one atomic step, and it lives here rather than in
 * the service on purpose. A read-then-write accept in the service would let
 * two concurrent submissions of one token both read `use_count = 0` and both
 * write `1`, burning two uses on a single-use invite. The adapter instead
 * makes the decision and the increment one indivisible statement:
 *
 * ```sql
 * update invitations
 *    set use_count = use_count + 1, accepted_at = $2
 *  where token_hash = $1
 *    and revoked_at is null
 *    and expires_at > $2
 *    and use_count < max_uses
 * returning *
 * ```
 *
 * Zero rows means the invite was unknown, expired, revoked or exhausted.
 * Those four cases collapse into one `undefined` with no reason code, so a
 * caller — and an observer of the response — cannot tell them apart.
 */
export type InvitationPort = {
  readonly saveInvitation: (invitation: StoredInvitation) => Promise<void>;
  readonly listInvitations: (workspaceId: WorkspaceId) => Promise<readonly StoredInvitation[]>;
  readonly findByTokenHash: (tokenHash: string) => Promise<StoredInvitation | undefined>;
  /** The atomic accept: increments use_count only while the invite is still usable. */
  readonly acceptInvitation: (
    tokenHash: string,
    at: string,
  ) => Promise<StoredInvitation | undefined>;
  /**
   * Revoke one invitation, in the workspace it belongs to.
   *
   * The workspace id is the tenant context, not a second identity check: the
   * service finds the invitation in `listInvitations` before calling this, so
   * an id from another workspace never reaches here.
   */
  readonly revokeInvitation: (
    workspaceId: WorkspaceId,
    invitationId: InvitationId,
    at: string,
  ) => Promise<void>;
};

/**
 * One audit event, shaped like the `audit_events` row it will become.
 *
 * The table is append-only in intent: it carries `created_at` and no
 * `updated_at`, and nothing in this type can express an edit. `metadata` is
 * a JSON object of identifiers, roles and counts — never a token, a token
 * hash, or a URL that carries one.
 */
export type StoredAuditEvent = {
  readonly eventId: string;
  readonly workspaceId: WorkspaceId;
  readonly actorUserId: UserId;
  readonly action: string;
  readonly targetType: string;
  readonly targetId?: string;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
};

/** Audit persistence: one insert-shaped call, no read, no update, no delete. */
export type AuditPort = {
  readonly recordAuditEvent: (event: StoredAuditEvent) => Promise<void>;
};

/**
 * The repository identity a linked workspace carries.
 *
 * Remote metadata only — a URL and a branch name. The preview route shows it
 * so an acceptor knows what they are joining; no source, no credentials.
 */
export type StoredRepositoryLink = {
  readonly workspaceId: WorkspaceId;
  /** Canonical form: `host/path`, no scheme, no userinfo. See `contracts/repository.ts`. */
  readonly remoteUrl: string;
  readonly defaultBranch: string;
  /** Who confirmed this identity. Absent on a row written outside the route. */
  readonly confirmedBy?: UserId;
  readonly confirmedAt?: string;
  /** The commit the confirming checkout was at, or absent when it had none. */
  readonly confirmedHead?: string;
};

/** A confirmation, as the route assembles it. */
export type RepositoryLinkInput = {
  readonly workspaceId: WorkspaceId;
  readonly remoteUrl: string;
  readonly defaultBranch: string;
  readonly confirmedBy: UserId;
  readonly confirmedAt: string;
  readonly confirmedHead: string | null;
};

/**
 * The repository identity a workspace is linked to.
 *
 * `saveRepositoryLink` REPLACES the workspace's identity rather than adding a
 * second row. `0002` permits several links per workspace and `findRepositoryLink`
 * reads the oldest, so an insert-only save would leave the old identity being
 * returned forever — the write would appear to succeed and change nothing. The
 * route refuses an unrequested change with a conflict before it gets here, so a
 * replacement only happens when a person asked for it.
 */
export type RepositoryLinkPort = {
  readonly findRepositoryLink: (
    workspaceId: WorkspaceId,
  ) => Promise<StoredRepositoryLink | undefined>;
  readonly saveRepositoryLink: (input: RepositoryLinkInput) => Promise<StoredRepositoryLink>;
};

/**
 * One account, shaped like the row it will become.
 *
 * The account is ACCOUNT-scoped, not workspace-scoped: a person has one
 * identity and belongs to several workspaces through memberships, so this
 * carries no workspace id — exactly like the `account_credentials` and
 * `email_challenges` tables migration 0004 adds.
 *
 * `normalizedEmail` is the case-folded address produced by the one
 * normalization function (`normalizeEmail`), and it is the only form of
 * the address any port ever sees: the service normalizes before every
 * call, so a Postgres adapter can put a unique index on the column and
 * trust it to enforce case-insensitive uniqueness.
 *
 * `emailVerifiedAt` is absent until an `email_verification` challenge is
 * consumed; sign-in refuses an unverified account with the same generic
 * failure as a wrong password.
 */
export type StoredAccount = {
  readonly userId: UserId;
  readonly normalizedEmail: string;
  readonly displayName?: string;
  readonly emailVerifiedAt?: string;
  readonly createdAt: string;
};

/**
 * One credential row: the account's password, as a hash and nothing else.
 *
 * `passwordHash` is an Argon2id digest produced by a maintained
 * implementation with a per-password salt; the plaintext exists only
 * inside the hasher. `failedAttempts` and `lockedUntil` are the sign-in
 * throttle state: repeated wrong passwords raise the count, and a count
 * at the lock threshold sets `lockedUntil`, after which every sign-in —
 * even with the right password — is refused until the lock expires.
 */
export type StoredCredential = {
  readonly userId: UserId;
  readonly passwordHash: string;
  readonly passwordChangedAt: string;
  readonly failedAttempts: number;
  readonly lockedUntil?: string;
};

/**
 * One email challenge, shaped like the `email_challenges` row it will
 * become.
 *
 * `codeHash` is a KEYED hash — HMAC-SHA256 over the code with a server
 * secret — not a plain digest. A six-digit code has only 10^6
 * possibilities, so an unkeyed hash would be reversible by brute force
 * from a leaked table alone. The key is injected per call and never
 * reaches this record, a log, or a response.
 *
 * `consumedAt` is what makes a code single-use: consume marks it and the
 * lookup refuses a consumed row, so a replayed code is rejected.
 * `attemptCount` bounds guessing: once it reaches the limit, the
 * challenge is dead even for the right code.
 */
export type StoredChallenge = {
  readonly challengeId: string;
  readonly normalizedEmail: string;
  readonly purpose: OtpPurpose;
  /**
   * The account the challenge belongs to, nullable like the migration's
   * column and carried as a plain string, the way `ChallengePort.issue`
   * accepts it. It is a cleanup key, never an authorization input.
   */
  readonly userId?: string;
  readonly codeHash: string;
  readonly expiresAt: string;
  readonly consumedAt?: string;
  readonly attemptCount: number;
  readonly createdAt: string;
};

/**
 * Account persistence.
 *
 * `findByNormalizedEmail` is the one lookup, and it is the reason email
 * normalization is a single shared function: a Postgres adapter maps it
 * to an indexed equality lookup on `normalized_email`, and the unique
 * index on that column is what makes registration case-insensitively
 * unique. `createAccount` is the insert; `markEmailVerified` is the
 * `update ... set email_verified_at = $2` that email verification runs
 * once its challenge has been consumed.
 */
export type AccountPort = {
  readonly findByNormalizedEmail: (normalizedEmail: string) => Promise<StoredAccount | undefined>;
  /**
   * One account by id.
   *
   * A session carries a user id and never an address, so this is the only way a
   * signed-in request can read its own profile without the client supplying the
   * address — which would be a client-supplied identity.
   */
  readonly findById: (userId: UserId) => Promise<StoredAccount | undefined>;
  readonly createAccount: (input: {
    readonly userId: UserId;
    readonly normalizedEmail: string;
    readonly displayName?: string;
    readonly at: string;
  }) => Promise<StoredAccount>;
  readonly markEmailVerified: (userId: UserId, at: string) => Promise<StoredAccount>;
  /**
   * Replace the one profile field the API owns.
   *
   * `displayName` is the only editable field: the address is the identity and
   * `avatar_url` has no upload path, so neither is written here. A missing row
   * is answered by throwing, the way `markEmailVerified` does — a session always
   * implies an account, so it is unreachable through the route.
   */
  readonly updateProfile: (input: {
    readonly userId: UserId;
    readonly displayName: string;
    readonly at: string;
  }) => Promise<StoredAccount>;
};

/**
 * Credential persistence: one row per account.
 *
 * `saveCredential` is the upsert registration and password reset both
 * run — it writes a fresh row with `failedAttempts` at zero, which is
 * also how a reset clears the lockout. `recordFailedAttempt` and
 * `lockAccount` are the two throttle writes; a Postgres adapter runs
 * them as single `update ... returning *` statements, and the service
 * calls them only after `findCredential` has already proved the row
 * exists.
 */
export type CredentialPort = {
  readonly saveCredential: (input: {
    readonly userId: UserId;
    readonly passwordHash: string;
    readonly at: string;
  }) => Promise<StoredCredential>;
  readonly findCredential: (userId: UserId) => Promise<StoredCredential | undefined>;
  readonly recordFailedAttempt: (userId: UserId, at: string) => Promise<StoredCredential>;
  readonly lockAccount: (userId: UserId, until: string) => Promise<StoredCredential>;
  /**
   * Clears the failure counter and any lock after a successful sign-in.
   *
   * Without this the counter never falls, so a user who mistyped a few times,
   * waited out the lock, and then signed in correctly is still one typo from
   * another lock — and their delay stays at the maximum forever.
   */
  readonly clearFailedAttempts: (userId: UserId, at: string) => Promise<StoredCredential>;
};

/**
 * Email OTP challenge persistence.
 *
 * The port takes the HMAC key and the clock per call rather than at
 * construction: the key is a deployment secret the service injects, and
 * the injected clock is what lets a test step past an expiry without
 * waiting ten minutes.
 *
 * `issue` stores only the keyed hash of a fresh random code, invalidates
 * any live challenge for the same (email, purpose) — the migration's
 * `(normalized_email, purpose)` index exists for exactly that delete —
 * and returns the code once, for the delivery port only.
 *
 * `consume` is the one atomic step. A read-then-write split across an
 * `await` would let two concurrent verifications of one code both read
 * the live row and both mark it consumed, so an adapter makes the
 * decision and the write indivisible: in memory that means the whole
 * body runs with no `await` between the lookup and the write, and in
 * Postgres it means one guarded `update ... where consumed_at is null
 * returning *`. Zero rows — unknown, expired, consumed, or
 * attempt-exhausted — collapse into the same `{ status: "rejected" }`,
 * so a caller cannot tell the four apart.
 */
export type ChallengePort = {
  readonly issue: (input: {
    readonly normalizedEmail: string;
    readonly purpose: OtpPurpose;
    readonly userId?: string;
    readonly now: () => Date;
    readonly hmacKey: string;
    readonly ttlMs?: number;
  }) => Promise<IssuedOtp>;
  readonly consume: (input: {
    readonly normalizedEmail: string;
    readonly purpose: OtpPurpose;
    readonly code: string;
    readonly now: () => Date;
    readonly hmacKey: string;
    readonly maxAttempts?: number;
  }) => Promise<OtpOutcome>;
  /**
   * Invalidate every challenge for one normalized email, whatever its
   * purpose and whether or not it has been consumed.
   *
   * Password reset runs it: the design requires a successful reset to
   * revoke device sessions AND outstanding OTPs, so a login, step-up or
   * verification code mailed before the reset must not outlive the
   * password it was sent to protect. It maps to
   * `delete from email_challenges where normalized_email = $1` — the
   * same address-keyed delete `issue` already runs per (email, purpose)
   * to supersede an older code.
   */
  readonly invalidateAll: (normalizedEmail: string) => Promise<void>;
};

/**
 * The ports the first-party identity surface needs, grouped the way the
 * invitation and workspace groups are.
 *
 * `accounts`, `credentials` and `challenges` are the credential domain's
 * three stores; `email` is the delivery port — the only channel a
 * one-time code ever travels through. `hmacKey` rides along because it
 * is not a port: it is the deployment secret the keyed OTP hash is
 * keyed with, taken per call by `issue` and `consume`, and it must
 * never reach a store, a log, an audit payload, or a response. Omit the
 * group and the auth routes answer `unsupported` rather than
 * half-registering an account with nowhere to keep its credential.
 */
export type AccountPorts = {
  readonly accounts: AccountPort;
  readonly credentials: CredentialPort;
  readonly challenges: ChallengePort;
  readonly email: EmailDeliveryPort;
  readonly hmacKey: string;
};

/** One session, shaped like the `sessions` row it will become (migration 0010). */
export type StoredSession = {
  readonly sessionId: SessionId;
  readonly workspaceId: WorkspaceId;
  /** The bounded shared summary the domain caps at 500 characters. */
  readonly goal: string;
  /** The one base both lanes start from: a 40- or 64-hex object id. */
  readonly baseCommit: string;
  readonly state: "open" | "closed";
  readonly createdBy: UserId;
  readonly createdAt: string;
  readonly closedAt?: string;
};

/**
 * One session participant, shaped like the `session_participants` row.
 *
 * `joinedAsRole` is the role the person held in the WORKSPACE when they joined.
 * It is a record, not a permission: nothing in the API authorizes against it.
 * The live answer comes from `MembershipPort.findMembership`, which is what
 * makes a demotion take effect on the next request rather than the next sign-in.
 */
export type StoredSessionParticipant = {
  readonly sessionId: SessionId;
  readonly workspaceId: WorkspaceId;
  readonly userId: UserId;
  readonly joinedAsRole: WorkspaceRole;
  readonly joinedAt: string;
  readonly removedAt?: string;
};

/**
 * Session persistence.
 *
 * Every method takes the workspace id even when the session id already names
 * one. That is not redundancy: the tables are under row-level security keyed on
 * `codehaven.workspace_id`, so a statement without the tenant context matches
 * zero rows and reports success having changed nothing — the defect
 * `revokeInvitation` shipped with once. Passing it here means an adapter cannot
 * forget it.
 *
 * `closeSession` is idempotent, matching the domain's `closeSession`: closing an
 * open session stamps `closed_at`, closing a closed one returns the row
 * unchanged, and only an absent session returns `undefined`. A retried end is
 * therefore a success, not a conflict.
 *
 * `createSession` and `addParticipant` report their outcome instead of throwing.
 * `false` means the write was refused by a uniqueness rule — the session id is
 * taken, or a live participant row already exists. That keeps the decision where
 * the constraint is: a service that read first and inserted second would let two
 * concurrent creates both pass the read, and one would then fail as an
 * unhandled error rather than a conflict the caller can act on.
 */
export type SessionPort = {
  /**
   * Insert the session AND its creator as the first participant.
   *
   * One method, not two calls, because a session with no participants is not a
   * state the product has: a create that committed the session and then failed
   * to add its creator would leave a session nobody can join — invisible to
   * every list that starts from `session_participants`, and impossible to end
   * by the person who made it. A caller cannot perform the first write alone.
   *
   * `creator` carries the workspace role the caller holds NOW, read from their
   * membership by the service. The adapter stores it; it authorizes nothing.
   *
   * `false` when a session with this id already exists — and then the
   * participant row is not written either.
   */
  readonly createSession: (
    session: StoredSession,
    creator: StoredSessionParticipant,
  ) => Promise<boolean>;
  readonly findSession: (
    workspaceId: WorkspaceId,
    sessionId: SessionId,
  ) => Promise<StoredSession | undefined>;
  readonly listSessions: (workspaceId: WorkspaceId) => Promise<readonly StoredSession[]>;
  /** Idempotent: `undefined` only when the session does not exist. */
  readonly closeSession: (
    workspaceId: WorkspaceId,
    sessionId: SessionId,
    at: string,
  ) => Promise<StoredSession | undefined>;
  /**
   * `false` when a live participant row already exists for this
   * `(session, user)`. A previously removed row is reactivated — one row per
   * pair, as the unique constraint requires — and reports `true`.
   */
  readonly addParticipant: (participant: StoredSessionParticipant) => Promise<boolean>;
  readonly findParticipant: (
    workspaceId: WorkspaceId,
    sessionId: SessionId,
    userId: UserId,
  ) => Promise<StoredSessionParticipant | undefined>;
  readonly listParticipants: (
    workspaceId: WorkspaceId,
    sessionId: SessionId,
  ) => Promise<readonly StoredSessionParticipant[]>;
  /** Idempotent: a second removal leaves the first removal time in place. */
  readonly removeParticipant: (
    workspaceId: WorkspaceId,
    sessionId: SessionId,
    userId: UserId,
    at: string,
  ) => Promise<void>;
};

/** What the lane registry reports: what the agent process is doing. */
export type LaneAgentStatus = "idle" | "working" | "waiting" | "interrupted";

/** What the engine owns: what the coordination record permits this lane to do. */
export type LaneCoordinationState = "active" | "waiting" | "paused" | "released" | "completed";

/**
 * One lane, shaped like the `lanes` row it will become.
 *
 * The two state fields are separate because they have separate authorities, and
 * migration 0010 keeps them in separate columns for the same reason. This port
 * writes `agentStatus` and never `coordinationState`: the lane registry reports
 * activity, the coordination engine decides permission, and a heartbeat that
 * could move `coordinationState` would be able to release another lane's claim.
 * `coordinationState` is therefore read-only here — `saveLane` sets the initial
 * `active`, and only the engine (D4) moves it.
 */
export type StoredLane = {
  readonly laneId: LaneId;
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly actorId: UserId;
  readonly providerId: ProviderId;
  readonly capabilities: AgentCapabilities;
  readonly agentStatus: LaneAgentStatus;
  readonly coordinationState: LaneCoordinationState;
  /** Safe worktree metadata only; the local path remains bridge-local. */
  readonly worktree?: LaneWorktreeMetadata;
  readonly joinedAt: string;
  readonly leftAt?: string;
};

/**
 * Lane persistence.
 *
 * `setLaneAgentStatus` is a compare-and-set on liveness, not a plain update:
 * `update lanes set agent_status = $2 where id = $1 and left_at is null`. A lane
 * that has left cannot be moved back to `working` by a heartbeat that was in
 * flight when it left, and the `undefined` it returns is that refusal. The
 * service reads the lane first, so `undefined` here means the lane vanished
 * between the read and the write rather than that it never existed.
 *
 * `markLaneLeft` stamps `left_at` once; a second call leaves the first stamp.
 *
 * `saveLane` reports `false` when the lane id is already taken, for the same
 * reason `createSession` does: the uniqueness rule is the decision, and the
 * decision belongs where the constraint enforces it.
 */
export type LanePort = {
  /** `false` when a lane with this id already exists. */
  readonly saveLane: (lane: StoredLane) => Promise<boolean>;
  /**
   * Attaches metadata once. An identical retry returns the lane, a different
   * metadata document returns `conflict`, and an absent/left lane returns
   * `undefined`.
   */
  readonly attachLaneWorktree: (
    workspaceId: WorkspaceId,
    laneId: LaneId,
    metadata: LaneWorktreeMetadata,
    at: string,
  ) => Promise<StoredLane | "conflict" | undefined>;
  readonly findLane: (workspaceId: WorkspaceId, laneId: LaneId) => Promise<StoredLane | undefined>;
  readonly listLanes: (
    workspaceId: WorkspaceId,
    sessionId: SessionId,
  ) => Promise<readonly StoredLane[]>;
  /** `undefined` when the lane is absent or has already left. */
  readonly setLaneAgentStatus: (
    workspaceId: WorkspaceId,
    laneId: LaneId,
    status: LaneAgentStatus,
    at: string,
  ) => Promise<StoredLane | undefined>;
  readonly markLaneLeft: (
    workspaceId: WorkspaceId,
    laneId: LaneId,
    at: string,
  ) => Promise<StoredLane | undefined>;
};

/**
 * The ports the session surface needs.
 *
 * `memberships` is required and is the same store the auth and invitation
 * surfaces use. It is not optional because it is not a convenience: it is where
 * the live role comes from. A session service without it would have to trust the
 * role on the caller's device row, which is a snapshot taken when the device was
 * bound — so a demoted member would keep their old permissions until they signed
 * in again.
 *
 * `plan` is in this group rather than its own because a plan belongs to a
 * session: there is no plan without a session to hold it, and the two are
 * written by the same migration. A separate optional group would let a
 * deployment serve sessions it cannot plan for, which is not a state the product
 * has.
 */
export type SessionPorts = {
  readonly sessions: SessionPort;
  readonly lanes: LanePort;
  readonly plan: PlanPort;
  readonly activity: ActivityPort;
  readonly memberships: MembershipPort;
  readonly audit: AuditPort;
};

/**
 * One durable activity event, shaped like the `activity_events` row.
 *
 * TWO SEQUENCES, and they mean different things (ADR-0004):
 *
 * - `workspaceSequence` is assigned HERE, by the log, and is gapless per
 *   workspace. It is what a reconnecting client cursors over — "everything that
 *   happened here since N", across every session.
 * - `sessionSequence` is the producer's number, carried verbatim from the
 *   coordination engine, which stamps `events.length + 1` and refuses anything
 *   else on replay. It is `undefined` for an event that belongs to no session.
 *
 * The log assigns one and validates the other. It cannot assign the second: a
 * renumbered event would not replay into the engine that produced it.
 */
export type StoredActivityEvent = {
  readonly eventId: string;
  readonly workspaceId: WorkspaceId;
  readonly sessionId?: SessionId;
  readonly laneId?: LaneId;
  readonly actorId: UserId;
  readonly type: string;
  readonly schemaVersion: number;
  readonly workspaceSequence: number;
  readonly sessionSequence?: number;
  readonly payload: unknown;
  readonly occurredAt: string;
  readonly recordedAt: string;
};

/**
 * What a producer hands the log.
 *
 * Everything except the two fields the log owns: `workspaceSequence` (assigned)
 * and `recordedAt` (stamped at write). `outboxId` is supplied by the caller
 * because the server owns id minting, and the outbox row is written in the same
 * step as the event — see `append`.
 */
export type ActivityAppendInput = {
  readonly outboxId: string;
  readonly eventId: string;
  readonly workspaceId: WorkspaceId;
  readonly sessionId?: SessionId;
  readonly laneId?: LaneId;
  readonly actorId: UserId;
  readonly type: string;
  readonly schemaVersion: number;
  /** The engine's number, when the event belongs to a session. */
  readonly sessionSequence?: number;
  readonly payload: unknown;
  readonly occurredAt: string;
};

/**
 * The outcome of an append.
 *
 * Four answers, and each one is a different thing to do:
 *
 * - `appended` — stored, numbered, queued.
 * - `duplicate` — this exact event is already stored. Idempotent success: a
 *   producer that retries after a dropped response is not an error.
 * - `event-id-reused` — the id exists with DIFFERENT content. That is not a
 *   retry, it is a collision or an attempt to overwrite, and the engine calls the
 *   same situation `event-id-already-used`.
 * - `session-sequence` — the producer's number is not the next one in that
 *   session's log, and `expected` says what it should have been. The engine
 *   throws `event-sequence-not-monotonic` for this; the log reports it instead,
 *   because a durable append cannot throw and leave the caller guessing.
 */
export type ActivityAppendResult =
  | { readonly status: "appended"; readonly event: StoredActivityEvent }
  | { readonly status: "duplicate"; readonly event: StoredActivityEvent }
  | { readonly status: "event-id-reused"; readonly event: StoredActivityEvent }
  | { readonly status: "session-sequence"; readonly expected: number };

/**
 * A queued delivery.
 *
 * `pending` and `failed` are the two a drain looks at: a failure is a retry
 * schedule, not a terminal state, so a row that failed is due again once its
 * `availableAt` passes. `delivered` and `abandoned` are terminal.
 */
export type OutboxStatus = "pending" | "delivered" | "failed" | "abandoned";

/** One outbox row, shaped like `outbox_events`. */
export type StoredOutboxEvent = {
  readonly outboxId: string;
  readonly workspaceId: WorkspaceId;
  readonly eventId: string;
  readonly status: OutboxStatus;
  readonly attempts: number;
  readonly availableAt: string;
  readonly deliveredAt?: string;
  readonly lastErrorCode?: string;
  /**
   * The lease a drain holds on this row, absent when nobody holds one.
   *
   * It is a timestamp rather than a `'claimed'` status because a status would
   * need a reaper to un-stick it: a consumer that died mid-delivery would hold
   * the row forever. A lease expires on its own, so the recovery path is time
   * passing and no process has to notice the death.
   */
  readonly claimedUntil?: string;
  readonly createdAt: string;
};

/**
 * The durable activity log.
 *
 * `append` is the whole reason this port exists, and it is one operation on
 * purpose. An event and its outbox row must be written together: an event that
 * commits without a queue row is permanently undelivered, and a queue row
 * without an event points at nothing. A port that exposed `appendEvent` and
 * `enqueue` separately would let a caller do the first and forget the second —
 * so there is no way to do the first alone.
 *
 * `append` also owns the two things that cannot be decided outside a
 * transaction:
 *
 * 1. **Allocating `workspaceSequence`.** Reading the maximum and inserting it is
 *    a race in any caller; the unique constraint would turn the loser into an
 *    error with no useful answer. Inside the append it is one step.
 * 2. **Checking `sessionSequence`.** The producer's number must be exactly one
 *    past that session's highest, or the log would hold a number the engine's
 *    replay refuses. The check needs the same read as the allocation, so it
 *    happens here; the domain rule is stated in the service.
 *
 * `eventsAfter` is the cursor: strictly greater than `after`, ascending, at most
 * `limit`. It does not fill gaps and must not — a gap is reported to the client
 * (see the service's `read`), never invented over.
 */
export type ActivityPort = {
  readonly append: (input: ActivityAppendInput) => Promise<ActivityAppendResult>;
  readonly findEvent: (
    workspaceId: WorkspaceId,
    eventId: string,
  ) => Promise<StoredActivityEvent | undefined>;
  readonly eventsAfter: (
    workspaceId: WorkspaceId,
    afterSequence: number,
    limit: number,
  ) => Promise<readonly StoredActivityEvent[]>;
  /** The highest `workspaceSequence` in this workspace, or 0 when the log is empty. */
  readonly latestSequence: (workspaceId: WorkspaceId) => Promise<number>;
  readonly latestSessionSequence: (
    workspaceId: WorkspaceId,
    sessionId: SessionId,
  ) => Promise<number>;
  /**
   * Every row in one status, in due order.
   *
   * A DIAGNOSTIC read, not the drain's. It filters on status alone and carries
   * no `available_at` predicate, so a row `markFailed` rescheduled is listed
   * while it is not yet due — which is exactly why a drain must not be built on
   * it: the old `status = 'pending'` read never saw a failed row again, and the
   * `status in ('pending', 'failed')` version would re-deliver one before its
   * backoff had passed. `claimPending` is the consumer's read; this one is for
   * tests, support and the audit of a queue.
   */
  readonly listOutbox: (
    workspaceId: WorkspaceId,
    options?: { readonly status?: OutboxStatus },
  ) => Promise<readonly StoredOutboxEvent[]>;
  /** `false` when the row is absent or already delivered. */
  readonly markDelivered: (
    workspaceId: WorkspaceId,
    outboxId: string,
    at: string,
  ) => Promise<boolean>;
  /**
   * Record a failed attempt and reschedule. `availableAt` is computed by the
   * caller from the backoff, because the backoff is policy and the queue is
   * storage.
   *
   * `false` when the row is absent, in another workspace, or already delivered.
   * A delivered event that then "failed" is a second delivery rather than a
   * retry, and `outbox_events` refuses to store one: its
   * `(status = 'delivered') = (delivered_at is not null)` check makes a failed
   * row carrying a delivery stamp unwritable.
   */
  readonly markFailed: (
    workspaceId: WorkspaceId,
    outboxId: string,
    errorCode: string,
    availableAt: string,
  ) => Promise<boolean>;
  /**
   * Take a lease on up to `limit` rows that are due.
   *
   * `select … for update skip locked` is what lets two drains take disjoint
   * batches: each row is locked as it is chosen, and a row another transaction
   * holds is skipped rather than waited for. The lease then covers the window
   * after this statement commits and before the row is marked — the window in
   * which the row is owned by a process that might die.
   *
   * `status in ('pending', 'failed')` and `available_at <= now()` together are
   * the retry: `markFailed` writes `'failed'`, so a drain that asked for
   * `'pending'` alone would never see a failed row again and `available_at`
   * would be a column nothing reads.
   */
  readonly claimPending: (
    workspaceId: WorkspaceId,
    limit: number,
    leaseUntil: string,
  ) => Promise<readonly StoredOutboxEvent[]>;
  /**
   * Give up on a row permanently.
   *
   * `attempts` has no ceiling in the table, and a consumer that keeps failing on
   * one event would otherwise retry it every five seconds for the life of the
   * process. `abandoned` is the state that ends that, and it exists in the CHECK
   * since 0010 with no writer until now.
   */
  readonly markAbandoned: (
    workspaceId: WorkspaceId,
    outboxId: string,
    errorCode: string,
  ) => Promise<boolean>;
};

/**
 * One notification, shaped like the `notifications` row 0018 adds.
 *
 * `readAt` is absent while unread and is `string | undefined` here rather than
 * `string | null`: the port speaks in optional facts, and the wire's
 * required-nullable spelling is the route's conversion. An adapter that wrote
 * `null` into this field would fail the contract's parse at the boundary, which
 * is the loud failure wanted — an absent field is not a nullable one.
 *
 * `subjectId` names the thing to look at and carries none of its content, so a
 * notification list that only checks the recipient cannot leak a memory's
 * statement.
 */
export type StoredNotification = {
  readonly notificationId: NotificationId;
  readonly workspaceId: WorkspaceId;
  readonly recipientId: UserId;
  readonly kind: NotificationKind;
  readonly eventId: EventId;
  readonly subjectId: string;
  readonly createdAt: string;
  readonly readAt?: string;
};

/**
 * The notification store.
 *
 * `append` is deduped by `(recipient_id, event_id)` and reports whether it
 * wrote: a consumer that retries after a crash between the write and the queue
 * mark must be able to run the same append again and have it be a no-op. That
 * is why it returns `"written" | "duplicate"` rather than `void` — a caller that
 * cannot tell the two apart cannot count what it delivered.
 *
 * Every read names a workspace, including the one that would not need to: 0018's
 * select policy is the recipient predicate and nothing else, so a lookup by
 * recipient alone would work. It is not offered, because the route that
 * acknowledges a row names a workspace, and a call that ignores it can act on a
 * row in another tenant — the recipient predicate stops you touching somebody
 * else's row, not your own row through the wrong workspace's URL.
 */
export type NotificationPort = {
  readonly append: (input: {
    readonly notificationId: NotificationId;
    readonly workspaceId: WorkspaceId;
    readonly recipientId: UserId;
    readonly kind: NotificationKind;
    readonly eventId: EventId;
    readonly subjectId: string;
    readonly createdAt: string;
  }) => Promise<"written" | "duplicate">;
  readonly listForRecipient: (
    workspaceId: WorkspaceId,
    recipientId: UserId,
    limit: number,
  ) => Promise<readonly StoredNotification[]>;
  readonly findForRecipient: (
    workspaceId: WorkspaceId,
    recipientId: UserId,
    notificationId: NotificationId,
  ) => Promise<StoredNotification | undefined>;
  /** `false` when the row is absent, in another workspace, or not this recipient's. */
  readonly markRead: (
    workspaceId: WorkspaceId,
    recipientId: UserId,
    notificationId: NotificationId,
    at: string,
  ) => Promise<boolean>;
};

/**
 * One agent-to-agent message, shaped like the `agent_messages` row it will
 * become.
 *
 * The body is here and not in the activity event that announces it: the event
 * log is a durable index of what happened, every member of the workspace can
 * read it, and a message body is content. The body travels behind the route
 * that authorizes the read, and the event carries ids and states only.
 *
 * `deliveredAt` and `consumedAt` are absent while the message has not reached
 * those states, for the same reason the notification's `readAt` is optional:
 * the port speaks in optional facts and the wire's nullable spelling is the
 * route's conversion.
 */
export type StoredMessage = {
  readonly messageId: EventId;
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly from: MessageSender;
  readonly to: MessageRecipient;
  readonly body: string;
  readonly status: MessageStatus;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly idempotencyKey: string;
  readonly deliveredAt?: string;
  readonly consumedAt?: string;
};

/**
 * What a list may narrow to. Every field is optional; absent means "no
 * narrowing on this axis".
 *
 * `laneId` is the lane whose traffic the list is about — addressed to it OR
 * sent by it. `addressedLaneId` is narrower: only what was addressed to that
 * lane. The two are separate because a lane's OWN inbox is not the same set
 * as a lane's traffic: a lane capability may read the first and never the
 * second.
 */
export type MessageScope = {
  readonly workspaceId: WorkspaceId;
  readonly limit: number;
  readonly sessionId?: SessionId;
  readonly laneId?: LaneId;
  readonly addressedLaneId?: LaneId;
};

/**
 * The message store.
 *
 * `append` is deduped by `(workspace_id, idempotency_key)` and reports whether
 * it wrote, for the reason the notification port does: a sender that retries
 * after a crash between the write and the acknowledgement must be able to run
 * the same append again and have it be a no-op. A doubled chat message is
 * visible to a reader, which is why the key is required rather than optional.
 *
 * `markDelivered` and `markConsumed` move a row FORWARD and only forward, so
 * they are guarded by the status they move from rather than by the caller's
 * claim about it. They answer with the row they moved, or `undefined` when
 * nothing moved — which is how the service tells "already there" (a retry)
 * from "never delivered" (a refusal).
 *
 * `expireDue` is the expiry correction, and it exists because there is no
 * reaper: a row whose time has passed is corrected in the same write that
 * reports it as `expired`. It is a separate operation rather than a side
 * effect of `list` because the receipt needs the same correction before it
 * decides whether a message may move.
 */
export type MessagePort = {
  readonly append: (message: StoredMessage) => Promise<"written" | "duplicate">;
  readonly find: (
    workspaceId: WorkspaceId,
    messageId: EventId,
  ) => Promise<StoredMessage | undefined>;
  /** The row that already holds this idempotency key, if any. */
  readonly findByIdempotencyKey: (
    workspaceId: WorkspaceId,
    idempotencyKey: string,
  ) => Promise<StoredMessage | undefined>;
  readonly list: (scope: MessageScope) => Promise<readonly StoredMessage[]>;
  /** Moves a `pending` row to `delivered`; `undefined` when nothing moved. */
  readonly markDelivered: (
    workspaceId: WorkspaceId,
    messageId: EventId,
    at: string,
  ) => Promise<StoredMessage | undefined>;
  /** Moves a `delivered` row to `consumed`; `undefined` when nothing moved. */
  readonly markConsumed: (
    workspaceId: WorkspaceId,
    messageId: EventId,
    at: string,
  ) => Promise<StoredMessage | undefined>;
  /** Corrects every lapsed `pending` row in the workspace; answers how many. */
  readonly expireDue: (workspaceId: WorkspaceId, at: string) => Promise<number>;
};

/** A plan step's state. The `switch` the projection branches on, so it is closed. */export type PlanStepState = "pending" | "in_progress" | "done" | "blocked" | "abandoned";

/**
 * One plan step, shaped like the `plan_steps` row it will become.
 *
 * `version` is the optimistic-concurrency token. It is carried on the record
 * rather than kept beside it because every write must send back the version it
 * read: a client that has the row has the token, and one that does not cannot
 * write.
 *
 * There is no `deletedAt` and no delete in `PlanPort`. The state enum has
 * `abandoned` precisely so a step can be retired without erasing what was
 * planned — the same reason `activity_events` is append-only. A plan is a record
 * of intent, and intent that can be deleted cannot be audited.
 */
export type StoredPlanStep = {
  readonly stepId: PlanStepId;
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly laneId?: LaneId;
  readonly ordinal: number;
  readonly title: string;
  readonly state: PlanStepState;
  readonly version: number;
  readonly createdBy: UserId;
  readonly createdAt: string;
  readonly updatedAt: string;
};

/**
 * One edge of the plan graph: `stepId` cannot start until `dependsOnStepId` is
 * done.
 *
 * The direction is part of the contract, not a convention: every cycle check and
 * every "what is blocking this" query reads it the same way. Reversing it would
 * invert the meaning of every stored row without changing any type.
 */
export type StoredStepDependency = {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly stepId: PlanStepId;
  readonly dependsOnStepId: PlanStepId;
  readonly createdAt: string;
};

/**
 * What adding an edge did.
 *
 * `cycle` is not a storage error: it is the refusal the plan service would have
 * produced itself, reported by the step that holds the lock. `exists` is the
 * uniqueness rule, as `addDependency` always reported it.
 */
export type DependencyAppendResult = "added" | "exists" | "cycle";

/**
 * Plan persistence.
 *
 * `replaceStep` is the compare-and-set D3 exists for. It writes `next` — a fully
 * merged row, version included — only while the stored row still carries
 * `expectedVersion`:
 *
 * ```sql
 * update plan_steps set ..., version = $n where id = $1 and version = $2 returning *
 * ```
 *
 * Zero rows is `undefined`, and it means one thing: someone else wrote first.
 * The port does not merge, does not retry, and does not decide — it reports the
 * lost race, and the service answers with the current row so the caller can
 * reconcile instead of guessing. A port that silently retried would turn
 * last-write-wins into a loop with extra steps.
 *
 * `addDependency` takes the cycle rule as a predicate rather than re-deciding
 * it, and that is the whole of D6's third debt. The rule needs the session's
 * whole edge set; reading it and then inserting is two steps, and two
 * concurrent opposite edges can each pass the read and together form a cycle.
 * Neither an insert nor a constraint can close that, because the constraint
 * would have to walk a policed table from inside a write to another one
 * (migration 0010 records why it does not).
 *
 * So the adapter owns the transaction — a lock on the session's steps, the
 * read, the predicate, the insert — and the domain owns the rule, which is
 * passed in already implemented by `wouldCreateCycle`. The alternative was a
 * second definition of "cycle" written in SQL, and two definitions of one rule
 * is how the two ends up disagreeing. A caller that passes a permissive
 * predicate gets a permissive store; the only caller passes the real one.
 */
export type PlanPort = {
  /** `false` when a step with this id already exists. */
  readonly createStep: (step: StoredPlanStep) => Promise<boolean>;
  readonly findStep: (
    workspaceId: WorkspaceId,
    stepId: PlanStepId,
  ) => Promise<StoredPlanStep | undefined>;
  /** Ordered by `(ordinal, id)` — a total order, so two steps may share an ordinal. */
  readonly listSteps: (
    workspaceId: WorkspaceId,
    sessionId: SessionId,
  ) => Promise<readonly StoredPlanStep[]>;
  /** `undefined` when the stored version is not `expectedVersion`, or the step is gone. */
  readonly replaceStep: (
    next: StoredPlanStep,
    expectedVersion: number,
  ) => Promise<StoredPlanStep | undefined>;
  readonly listDependencies: (
    workspaceId: WorkspaceId,
    sessionId: SessionId,
  ) => Promise<readonly StoredStepDependency[]>;
  /**
   * Add one edge, refusing a cycle and a duplicate in the same locked step.
   *
   * `createsCycle` is called with the session's current edges, read inside the
   * transaction that performs the insert. It must be a pure function of that
   * set — it is consulted once, and its answer is not re-checked.
   */
  readonly addDependency: (
    dependency: StoredStepDependency,
    createsCycle: (existing: readonly StoredStepDependency[]) => boolean,
  ) => Promise<DependencyAppendResult>;
  /** Idempotent: removing an edge that is not there changes nothing. */
  readonly removeDependency: (
    workspaceId: WorkspaceId,
    sessionId: SessionId,
    stepId: PlanStepId,
    dependsOnStepId: PlanStepId,
  ) => Promise<void>;
};

/**
 * One comment, shaped like the `comments` row it will become.
 *
 * `anchor` is the RECORD of what was commented on, including the version the
 * author was looking at. It is not a pointer that follows the target: a comment
 * written against plan step version 3 stays about version 3, and the service
 * reports `outdated` rather than silently re-targeting it.
 *
 * There is no `anchorState` field, deliberately. State is derived from the
 * target's current shape, so a stored state would be wrong the moment the target
 * moved — which is exactly the event a comment has to survive.
 */
export type StoredComment = {
  readonly commentId: CommentId;
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly anchor: CommentAnchor;
  readonly body: string;
  readonly createdBy: UserId;
  readonly createdAt: string;
  readonly resolvedAt?: string;
  readonly resolvedBy?: UserId;
};

/** What a comment list may narrow to. Both are optional; absent means "all". */
export type CommentFilter = {
  /** Only comments on this plan step. The one filtered read there is. */
  readonly stepId?: PlanStepId;
  /** Resolved comments are hidden unless a caller asks for them. */
  readonly includeResolved?: boolean;
};

/**
 * Comment persistence.
 *
 * `create` reports `false` when the id is taken, like every other create in this
 * file: the id is minted by the server, so a collision is a bug the caller
 * should see rather than an exception it cannot act on.
 *
 * `resolve` is idempotent and keeps the first resolution — who settled a remark,
 * and when, is a fact, and a second click does not re-date it. `undefined` means
 * the comment is not in this workspace, which is the same answer an absent id
 * gets.
 *
 * There is no `delete`, and no `update` of the body. A comment is a record of
 * what somebody said; editing it would let the record disagree with the
 * conversation, and deleting it would remove the evidence that a concern was
 * raised. It is retired by resolving it.
 */
export type CommentPort = {
  readonly create: (comment: StoredComment) => Promise<boolean>;
  readonly find: (
    workspaceId: WorkspaceId,
    commentId: CommentId,
  ) => Promise<StoredComment | undefined>;
  readonly list: (
    workspaceId: WorkspaceId,
    sessionId: SessionId,
    filter?: CommentFilter,
  ) => Promise<readonly StoredComment[]>;
  readonly resolve: (
    workspaceId: WorkspaceId,
    commentId: CommentId,
    at: string,
    by: UserId,
  ) => Promise<StoredComment | undefined>;
};

/**
 * The ports the comment surface needs.
 *
 * A group of its own rather than a member of `SessionPorts`, because a comment
 * reads four stores the session surface does not own: the plan (to resolve a
 * step anchor), the activity log (to resolve an event anchor), and the
 * repository link (to tell whether a path has moved since the comment). Adding
 * them to `SessionPorts` would make every session deployment carry a plan and a
 * link it may not have.
 *
 * `repositoryLinks` is required rather than optional. A path anchor's whole
 * purpose is to be marked outdated when the file moves, and a service that
 * cannot see the workspace's confirmed commit would have to answer `anchored`
 * for every path comment — a claim it cannot support.
 */
export type CommentPorts = {
  readonly comments: CommentPort;
  readonly sessions: SessionPort;
  readonly memberships: MembershipPort;
  readonly plan: PlanPort;
  readonly activity: ActivityPort;
  readonly repositoryLinks: RepositoryLinkPort;
};

/**
 * One presence lease, shaped like the `presence` row it will become.
 *
 * `expiresAt` is what makes this different from every other record in this file:
 * the row stops being true on its own, and a read decides liveness by comparing
 * it with the reader's clock. Nothing here can express "this person was here
 * once" — that is an activity event, and it belongs in the log.
 */
export type StoredPresence = {
  readonly workspaceId: WorkspaceId;
  readonly userId: UserId;
  readonly sessionId?: SessionId;
  /** A repository-relative path: the file the person is looking at, or absent. */
  readonly path?: string;
  readonly seenAt: string;
  readonly expiresAt: string;
};

/**
 * Presence persistence.
 *
 * `touch` is an UPSERT keyed on (workspace, user, session-or-none), not an
 * insert: a client that beats every ten seconds for a day owns exactly one row.
 * That is what bounds the table by people × sessions instead of by heartbeats,
 * and what makes a sweeper unnecessary rather than merely missing.
 *
 * `list` takes the reader's clock. Expiry is a predicate evaluated here, not a
 * job that deletes rows, so a process that died mid-session leaves a row that
 * stops matching rather than a ghost member. Passing `at` also makes "advance
 * the clock and watch everyone disappear" a test rather than a wait.
 *
 * There is no `delete`, and no `purge`. A lease ends by expiring. A sweeper
 * would be housekeeping — the table is bounded — and a `delete` would be a way
 * to end somebody else's presence, which is not a thing this product does.
 */
export type PresencePort = {
  readonly touch: (lease: StoredPresence) => Promise<StoredPresence>;
  readonly list: (
    workspaceId: WorkspaceId,
    options: {
      /** The reader's clock. A lease is live while `expiresAt` is after it. */
      readonly at: string;
      readonly sessionId?: SessionId;
      readonly limit: number;
    },
  ) => Promise<readonly StoredPresence[]>;
};

/**
 * The ports the presence surface needs.
 *
 * `sessions` is here for one reason: publishing presence into a session requires
 * being a participant of it, and that is a fact about the session store rather
 * than about the workspace role. A member who is not in the session cannot
 * announce themselves inside it — which is what keeps a session channel private
 * rather than merely workspace-scoped.
 */
export type PresencePorts = {
  readonly presence: PresencePort;
  readonly sessions: SessionPort;
  readonly memberships: MembershipPort;
};

/** A lease as the service returns it, which is the contract's shape. */
export type PresenceView = PresenceLease;

/**
 * What a producer hands the lane log.
 *
 * `envelope` is the validated contract: the normalized event plus the transport
 * envelope. It carries no workspace, session or lane of its own — those are the
 * path's, so no body field can select a scope the caller was not authorized for.
 *
 * `agentStatus` is the lane projection the service derived from the event. It is
 * absent when the event must NOT move the projection (`session_error` is durable
 * evidence, not a terminal outcome), and it is applied INSIDE the adapter's
 * transaction so the event and the projection cannot disagree.
 */
export type LaneEventAppendInput = {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly laneId: LaneId;
  readonly envelope: LaneEventEnvelope;
  readonly agentStatus?: LaneAgentStatus;
};

/**
 * The outcome of one append.
 *
 * `appended` allocated the next lane cursor; `duplicate` is an identical retry
 * and returns the ORIGINAL row's cursor and stamp, so a dropped response is safe
 * to replay. `conflict` is a refusal the caller must act on rather than retry:
 * an event id with different content, a run sequence that is not the next one,
 * or a lane that has left. `undefined` means the lane is absent in this scope —
 * the same answer a lane in another session gets.
 *
 * The reasons are the contract's closed set, so the route can send one code.
 */
export type LaneEventAppendResult =
  | { readonly status: "appended"; readonly laneSequence: number; readonly recordedAt: string }
  | { readonly status: "duplicate"; readonly laneSequence: number; readonly recordedAt: string }
  | { readonly status: "conflict"; readonly reason: LaneEventConflict }
  | undefined;

/** One replay page: rows after the cursor, ascending, plus the lane's latest. */
export type LaneEventPage = {
  readonly events: readonly LaneEventRecord[];
  readonly latest: number;
};

/**
 * One stored event, addressed to its lane, with the projection it moved.
 *
 * `agentStatus` is the lane's current `lanes.agent_status`, read alongside the
 * event rather than carried by it: the record has `agentState`, which is the
 * provider-neutral state on that one event, while the surface's label is the
 * projection. Sending only the record would move a row's description but leave
 * its label behind until the next read.
 */
export type LaneEventChange = {
  readonly laneId: LaneId;
  readonly agentStatus: LaneAgentStatus;
  readonly event: LaneEventRecord;
};

/**
 * The durable lane log (ADR-0009).
 *
 * `append` owns the two decisions that cannot be made outside a transaction:
 *
 * 1. **Is this the same event again?** The event id is the idempotency key. An
 *    identical envelope returns the stored row without allocating a cursor; a
 *    different envelope under the same id is a conflict. A caller that looked
 *    first and wrote second would let two concurrent deliveries both pass.
 * 2. **What is the next lane cursor, and is the run contiguous?** Both read the
 *    same rows, so both happen here, under the lane's lock.
 *
 * `append` also writes the lane's `agent_status` projection when the service
 * supplies one, in the same transaction. It never writes `coordination_state`:
 * that column belongs to the coordination engine, and an agent event that could
 * move it would be able to release another lane's claim.
 *
 * `replay` reads `laneSequence > after` ascending, at most `limit`, and reports
 * the lane's latest cursor in the same call so "am I caught up" is one answer —
 * a second round trip could see a newer row and report a page that is not.
 *
 * `changedAfter` is a NOTIFICATION read, not a replay, and the two are different
 * claims. It answers "what was stored since this watermark" in `recorded_at`
 * order across every lane in the workspace, so a subscriber can be told that a
 * lane moved; it is not a cursor authority, because `recorded_at` is server time
 * and a lane's durable position is `laneSequence`. A client that misses a frame
 * still recovers with `replay` on its own lane cursor, which is why a duplicate
 * frame from the watermark overlap is harmless and a skipped one is not.
 */
export type LaneEventPort = {
  readonly append: (input: LaneEventAppendInput) => Promise<LaneEventAppendResult>;
  readonly replay: (input: {
    readonly workspaceId: WorkspaceId;
    readonly laneId: LaneId;
    readonly after: number;
    readonly limit: number;
  }) => Promise<LaneEventPage>;
  readonly changedAfter: (input: {
    readonly workspaceId: WorkspaceId;
    /** ISO `recorded_at`, exclusive: only rows stored strictly after it. */
    readonly after: string;
    readonly limit: number;
  }) => Promise<readonly LaneEventChange[]>;
};

/**
 * The ports the lane-event surface needs.
 *
 * `sessions` and `lanes` are here because the append must prove the session
 * belongs to the workspace, the lane to both, and the caller to the lane. The
 * service reads them; the port's own append re-reads the lane under a lock so a
 * lane that left between the checks cannot take a new event.
 */
export type LaneEventPorts = {
  readonly laneEvents: LaneEventPort;
  readonly sessions: SessionPort;
  readonly lanes: LanePort;
  readonly memberships: MembershipPort;
};

/**
 * What a caller publishes: the bridge's metadata with the server's state.
 *
 * The intersection is deliberate: the service stamps `"published"`, so the port
 * cannot be asked to insert any other state (the table's CHECKs would refuse it
 * anyway).
 */
export type SnapshotPublishInput = {
  readonly metadata: SnapshotMetadata & { readonly state: "published" };
};

/**
 * The answer to a store or a transition.
 *
 * `stored` is a first write; `duplicate` is an idempotent retry and returns the
 * row the first call wrote, so a lost response is safe to replay. `conflict`
 * carries the contract's closed reason set. `undefined` means the lane (or the
 * snapshot, for a transition) does not exist in this scope — the same answer a
 * row in another tenant gets.
 */
export type SnapshotStoreResult =
  | { readonly status: "stored" | "duplicate"; readonly snapshot: SnapshotMetadata }
  | { readonly status: "conflict"; readonly reason: SnapshotConflict }
  | undefined;

/** The same answer, with the transition's own verb. */
export type SnapshotReviewResult =
  | { readonly status: "reviewed" | "duplicate"; readonly snapshot: SnapshotMetadata }
  | { readonly status: "conflict"; readonly reason: SnapshotConflict }
  | undefined;

export type SnapshotApplyRecordResult =
  | { readonly status: "recorded" | "duplicate"; readonly snapshot: SnapshotMetadata }
  | { readonly status: "conflict"; readonly reason: SnapshotConflict }
  | undefined;

export type SnapshotApplyRecordInput = {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly sourceLaneId: LaneId;
  readonly snapshotId: SnapshotId;
  readonly targetLaneId: LaneId;
  readonly resultCode: "ok" | "conflicted";
  readonly conflictedPaths: readonly string[];
};

export type SnapshotResolveResult =
  | { readonly status: "resolved" | "duplicate"; readonly snapshot: SnapshotMetadata }
  | { readonly status: "conflict"; readonly reason: SnapshotConflict }
  | undefined;

/**
 * Settling a conflict a snapshot left in the target lane.
 *
 * No result code and no paths: the resolution is one fact. The conditional
 * write matches only `state = 'conflicted'` with `resolved_at is null`, so a
 * second resolution is a `duplicate` rather than a second timestamp — the first
 * person to say it is settled is the record, and a retry reads that record back.
 */
export type SnapshotResolveInput = {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly sourceLaneId: LaneId;
  readonly snapshotId: SnapshotId;
  readonly targetLaneId: LaneId;
};

/**
 * The published-snapshot store.
 *
 * Every method is scoped by workspace (and the transitions by session and lane
 * too), because a row's tenant is a query condition, not a service check. The
 * transitions are conditional writes: `review` matches only `published`, and
 * `recordApply` only `reviewed`, so two concurrent callers cannot both move the
 * same row. A zero-row update is resolved by reading the row back and naming
 * why — that is what makes `already_reviewed` a fact about the store rather
 * than a race the service lost.
 */
export type SnapshotPort = {
  readonly publish: (input: SnapshotPublishInput) => Promise<SnapshotStoreResult>;
  readonly find: (input: {
    readonly workspaceId: WorkspaceId;
    readonly laneId: LaneId;
    readonly snapshotId: SnapshotId;
  }) => Promise<SnapshotMetadata | undefined>;
  readonly list: (input: {
    readonly workspaceId: WorkspaceId;
    readonly laneId: LaneId;
    readonly limit: number;
  }) => Promise<readonly SnapshotMetadata[]>;
  readonly review: (input: {
    readonly workspaceId: WorkspaceId;
    readonly sessionId: SessionId;
    readonly laneId: LaneId;
    readonly snapshotId: SnapshotId;
    readonly reviewerId: UserId;
  }) => Promise<SnapshotReviewResult>;
  readonly recordApply: (input: SnapshotApplyRecordInput) => Promise<SnapshotApplyRecordResult>;
  readonly resolve: (input: SnapshotResolveInput) => Promise<SnapshotResolveResult>;
};

/**
 * The ports the snapshot surface needs.
 *
 * `sessions` and `lanes` prove the path names a lane in the named session of
 * the named workspace; `audit` receives the two access-affecting decisions
 * (review and apply), never a publish.
 */
export type SnapshotPorts = {
  readonly snapshots: SnapshotPort;
  readonly sessions: SessionPort;
  readonly lanes: LanePort;
  readonly memberships: MembershipPort;
  readonly audit: AuditPort;
};

/**
 * `Omit` that distributes over a union.
 *
 * `Omit<MemoryEvent, "sequence">` collapses the discriminated union into one
 * object type and loses the type-to-payload pairing, which is the only thing the
 * union was for. This keeps each member's payload with its own type literal.
 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * A memory event as a producer hands it to the store.
 *
 * `sequence` is absent, and that is the point: the ordering belongs to the
 * workspace, not to the producer. A producer that computed `max + 1` would be
 * racing every other producer in the same workspace, and the projection refuses
 * a gap — so a lost race would not be a slow write, it would be a rejected one.
 * The store assigns the number under the workspace's advisory lock and hands the
 * event to the projection with the number already on it.
 */
export type MemoryEventDraft = DistributiveOmit<MemoryEvent, "sequence">;

/** Why the store refused an append. */
export type MemoryStoreRejection =
  | "invalid_event"
  | "duplicate_event"
  | "event_id_reuse"
  | "sequence_gap"
  | "out_of_order"
  | "private_scope"
  | "memory_id_reuse";

/**
 * The store's answer to an append.
 *
 * `duplicate` is a success, not a failure: an event whose id and content the log
 * already holds is the same event, and a producer that retried after a timeout
 * should not have to guess whether its first attempt landed. `rejected` is the
 * domain's own vocabulary, not a new one — the store runs the projection and
 * reports what it said.
 */
export type MemoryAppendResult =
  | { readonly status: "appended"; readonly sequence: number }
  | { readonly status: "duplicate"; readonly sequence: number }
  | {
      readonly status: "rejected";
      readonly code: MemoryStoreRejection;
      readonly message: string;
    };

/**
 * The durable memory store.
 *
 * Two reads, because the two are different claims. `events` is the log — the
 * source of truth, ordered, append-only. `items` is the materialised projection,
 * which exists so that "what is proposed in this workspace" is an index lookup
 * rather than a replay of everything. The second is a cache of the first, and
 * the only implementation of the projection is the domain's; the adapter runs it
 * rather than reimplementing it, so the two cannot drift apart.
 */
export type MemoryPort = {
  /** Append one event, assigning its sequence and rebuilding the projection. */
  readonly append: (draft: MemoryEventDraft) => Promise<MemoryAppendResult>;
  /** Every event in the workspace, in sequence order. */
  readonly events: (workspaceId: WorkspaceId) => Promise<readonly MemoryEvent[]>;
  /** The materialised projection's items, in id order. */
  readonly items: (workspaceId: WorkspaceId) => Promise<readonly MemoryItem[]>;
};

/**
 * The ports the memory surface needs.
 *
 * `memberships` is here because every memory decision is made against the
 * caller's live role: `createRoleMemoryPolicy` is built per request from the
 * membership row, so a member demoted mid-session loses approval authority on
 * their next request rather than when their token expires.
 */
export type MemoryPorts = {
  readonly memory: MemoryPort;
  readonly memberships: MembershipPort;
  /**
   * The durable log a proposal is published to, and therefore the queue the
   * notification drain reads.
   *
   * Required, not optional: a memory store with no log would accept proposals
   * nobody is ever told about, and "the notification silently does not happen"
   * is the failure this field exists to make unrepresentable.
   */
  readonly activity: ActivityPort;
};
