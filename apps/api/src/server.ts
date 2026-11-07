// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so node:http and Buffer resolve.
/// <reference types="node" />
import { randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { authorize } from "@codehaven/collaboration-domain";
import {
  type CommentId,
  canonicalRemoteUrlSchema,
  commentIdSchema,
  type DeviceId,
  LANE_EVENT_PAGE_LIMIT,
  type LaneEventRecord,
  type LaneId,
  laneCapabilityResultSchema,
  laneIdSchema,
  laneWorktreeMetadataSchema,
  type MemoryAnchor,
  type MemoryClaimInput,
  type MemoryId,
  type MemoryItem,
  type MemoryKind,
  type MemoryScope,
  type MemorySourceRef,
  memoryIdSchema,
  memoryKindSchema,
  memoryScopeSchema,
  messageListResultSchema,
  messageReceiptResultSchema,
  messageSendResultSchema,
  NOTIFICATION_PAGE_LIMIT,
  type NotificationId,
  notificationIdSchema,
  notificationListResultSchema,
  notificationReadResultSchema,
  type PlanStepId,
  type PresenceLease,
  planStepIdSchema,
  repositoryBranchSchema,
  repositoryCommitSchema,
  type SessionId,
  type SnapshotId,
  sessionIdSchema,
  snapshotIdSchema,
  snapshotListResultSchema,
  snapshotResultSchema,
  type UserId,
  userIdSchema,
  uuidSchema,
  type WorkspaceId,
  type WorkspaceRole,
  workspaceIdSchema,
  workspaceRoleSchema,
} from "@codehaven/contracts";
import type { FreshnessResult } from "@codehaven/memory-core";
import { createAuditRecorder } from "./audit.ts";
import { createSessionService, type SignInInput } from "./auth/sessions.ts";
import { createTokenService, type IssuedTokens } from "./auth/tokens.ts";
import {
  type ActivityRejection,
  createCollaborationActivityService,
  DEFAULT_ACTIVITY_LIMIT,
  parseCursor,
} from "./collaboration-activity.ts";
import {
  type CommentRejection,
  type CommentView,
  createCollaborationCommentService,
} from "./collaboration-comments.ts";
import { createCollaborationMemoryService, type MemoryRejection } from "./collaboration-memory.ts";
import { createCollaborationPlanService, type PlanRejection } from "./collaboration-plan.ts";
import {
  createCollaborationPresenceService,
  type PresenceRejection,
} from "./collaboration-presence.ts";
import {
  createCollaborationSessionService,
  type SessionRejection,
} from "./collaboration-sessions.ts";
import { createAccountService, isAcceptablePassword } from "./credentials/accounts.ts";
import { normalizeEmail } from "./credentials/email.ts";
import { OTP_LENGTH, type OtpPurpose } from "./credentials/otp.ts";
import { createArgon2Hasher } from "./credentials/password.ts";
import { type ApiError, apiError, unauthorized } from "./errors.ts";
import { type CreatedInvitation, createInvitationService } from "./invitations.ts";
import { createLaneEventService, type LaneEventRejection } from "./lane-events.ts";
import {
  createMessageService,
  type MessageCaller,
  type MessageRejection,
} from "./messages.ts";
import { authenticate } from "./middleware/authenticate.ts";
import { DRAIN_LIMIT, type NotificationService } from "./notifications.ts";
import type {
  AccountPorts,
  ActivityPort,
  AuditPort,
  CommentPorts,
  InvitationId,
  InvitationPort,
  LaneEventPorts,
  LanePort,
  MembershipPort,
  MembershipWritePort,
  MemoryPorts,
  MemoryStoreRejection,
  MessagePort,
  PresencePorts,
  RepositoryLinkPort,
  SessionPort,
  SessionPorts,
  SnapshotPorts,
  StoredActivityEvent,
  StoredLane,
  StoredNotification,
  StoredPlanStep,
  StoredRepositoryLink,
  StoredSession,
  StoredSessionParticipant,
  StoredStepDependency,
  TokenPort,
  WorkspacePort,
} from "./ports.ts";
import { createRateLimiter, type RateLimitConfig } from "./ratelimit.ts";
import { mintRealtimeTicket, verifyRealtimeTicket } from "./realtime.ts";
import { createRealtimeStream, type RealtimeStreamConfig } from "./realtime-stream.ts";
import { createSnapshotService, type SnapshotRejection } from "./snapshots.ts";

/** Requests are three small JSON fields; anything larger is not a client. */
const MAX_BODY_BYTES = 64 * 1024;

export type ApiPorts = {
  readonly devices: TokenPort;
  readonly memberships: MembershipPort;
};

/**
 * The ports the invitation surface needs, grouped so the two-port wiring of
 * the auth slice stays a valid `createApiServer` call.
 *
 * Omit the group and the invitation routes answer `unsupported` rather than
 * half-working: a server that cannot persist an invite must not pretend to
 * mint one.
 */
export type InvitationPorts = {
  readonly invitations: InvitationPort;
  readonly membershipWrites: MembershipWritePort;
  readonly audit: AuditPort;
  readonly repositoryLinks: RepositoryLinkPort;
};

/**
 * The notification surface: the built consumer and the trail it writes to.
 *
 * The service is built by the composition root rather than here, because the
 * drain and the memory route's producer must share ONE activity port — a
 * second instance would publish a proposal into a queue the drain never reads,
 * which is an empty list that looks like "no news" rather than a wiring bug.
 * Building it beside the port group is how that sharing is made visible.
 *
 * `audit` is required for the same reason it is required in the other groups:
 * an acknowledgement that is not recorded is an access decision that did not
 * happen. Omit the group and both routes answer `unsupported`.
 */
export type NotificationPorts = {
  readonly service: NotificationService;
  readonly audit: AuditPort;
};

/**
 * The ports the message surface (I7) needs.
 *
 * The group carries the stores rather than a built service, unlike the
 * notification group, because the message service signs lane capabilities:
 * the secret and the clock are the server's, so the service is built once
 * inside `createApiServer` and no caller can hand in a service signed with a
 * different key. `sessions` travels with the group because a message lives in
 * a session — the composition root wires the same instance the coordination
 * surface uses, and a future session-addressed check must not need a second
 * store to be introduced at the call site.
 */
export type MessagePorts = {
  readonly messages: MessagePort;
  readonly sessions: SessionPort;
  readonly lanes: LanePort;
  readonly memberships: MembershipPort;
  readonly activity: ActivityPort;
};

/**
 * The ports the workspace-bootstrap surface needs.
 *
 * `membershipWrites` and `audit` are shared with `InvitationPorts` — one
 * membership store and one audit trail across the whole API — so the two
 * groups are wired to the same instances in practice. `workspaces` is the new
 * port this slice adds. Omit the group and the workspace routes answer
 * `unsupported` rather than half-creating a workspace with nowhere to put it.
 */
export type WorkspacePorts = {
  readonly workspaces: WorkspacePort;
  readonly membershipWrites: MembershipWritePort;
  readonly audit: AuditPort;
  /**
   * Required, not optional: the repository identity routes are part of CP2, and
   * a server that cannot read or record a workspace's repository would have to
   * answer `unsupported` for a feature the product depends on.
   */
  readonly repositoryLinks: RepositoryLinkPort;
};

/** The one message every authorization denial produces. */
const FORBIDDEN_MESSAGE = "the actor is not allowed to perform this action";

/** The one message every unusable invite produces, whichever way it is unusable. */
const INVITATION_UNUSABLE_MESSAGE = "the invitation is not usable";

/** The one message every absent invite, member or workspace produces. */
const NOT_FOUND_MESSAGE = "the requested resource is not available";

/**
 * The three session messages.
 *
 * `SESSION_CONFLICT_MESSAGE` covers a claim already taken, a participant already
 * present, and a stale heartbeat — three situations with one honest answer:
 * re-read and decide again. `SESSION_CLOSED_MESSAGE` is separate because it is
 * actionable: the client should not retry, it should pick another session.
 */
const SESSION_CONFLICT_MESSAGE = "the session state does not allow this change";
const SESSION_CLOSED_MESSAGE = "the session is closed";
const SESSION_INVALID_MESSAGE = "the session request is not valid";
const SESSION_ALREADY_EXISTS_MESSAGE = "the id is already in use";

/**
 * The plan messages.
 *
 * `PLAN_VERSION_CONFLICT_MESSAGE` says what happened, not what to do about it —
 * the `details` carry the row that won, and a message that also prescribed a
 * merge would be prescribing it for a client whose situation we cannot see.
 */
const PLAN_INVALID_MESSAGE = "the plan request is not valid";
const PLAN_ALREADY_EXISTS_MESSAGE = "the plan step or dependency already exists";
const PLAN_CYCLE_MESSAGE = "the dependency would create a cycle";
const PLAN_VERSION_CONFLICT_MESSAGE = "the plan step was changed by someone else";

/**
 * The activity messages.
 *
 * `ACTIVITY_SEQUENCE_MESSAGE` is what a producer sees when it has fallen behind
 * the session's log. It says the number was refused, and `details.expected` says
 * what the log wanted.
 */
const ACTIVITY_INVALID_MESSAGE = "the activity request is not valid";

/**
 * The two comment messages.
 *
 * `COMMENT_INVALID_MESSAGE` covers a body that says nothing and an anchor of the
 * wrong shape with one answer, because both mean "the request was not a
 * comment". `COMMENT_ID_TAKEN_MESSAGE` is separate because it is actionable: a
 * client that reuses a comment id picked one that already exists.
 */
const COMMENT_INVALID_MESSAGE = "the comment request is not valid";
const COMMENT_ID_TAKEN_MESSAGE = "the comment id is already in use";

/**
 * The presence messages.
 *
 * `PRESENCE_NOT_A_PARTICIPANT_MESSAGE` is separate because it is the one refusal
 * a client can act on: join the session, then announce yourself. The others all
 * collapse into "the request was not a heartbeat".
 */
const PRESENCE_UNSUPPORTED_MESSAGE = "presence is not available on this server";
const PRESENCE_INVALID_MESSAGE = "the presence request is not valid";
const PRESENCE_NOT_A_PARTICIPANT_MESSAGE = "the actor is not a participant of this session";

/**
 * The lane-event messages (ADR-0009).
 *
 * A conflict carries one message and a `details.reason`, because the reason is
 * the machine-readable part and the sentence would otherwise have to be three
 * sentences a client parses. A refused envelope keeps the generic message: the
 * value that failed is never echoed, and naming the field would name the value
 * for anyone who can guess it.
 */
const LANE_EVENT_UNSUPPORTED_MESSAGE = "lane events are not available on this server";
const LANE_EVENT_INVALID_MESSAGE = "the lane event request is not valid";
const LANE_EVENT_CONFLICT_MESSAGE = "the event conflicts with the lane log";

/**
 * The snapshot messages (CP6.7).
 *
 * A conflict carries one message and a `details.reason`, like the lane log: the
 * reason is the machine-readable part and a client branches on it rather than
 * on prose. A refused snapshot keeps the generic message — the value that
 * failed is never echoed.
 */
const SNAPSHOT_UNSUPPORTED_MESSAGE = "snapshots are not available on this server";
const SNAPSHOT_INVALID_MESSAGE = "the snapshot request is not valid";
const SNAPSHOT_CONFLICT_MESSAGE = "the snapshot request conflicts with its recorded state";

/**
 * The memory messages.
 *
 * A refused event keeps the store's own words: the store reports the contract's
 * issue (`payload.statement: must not carry a credential`) and paraphrasing that
 * would turn an actionable refusal into "the request was not valid".
 */
const MEMORY_UNSUPPORTED_MESSAGE = "memory is not available on this server";
const MEMORY_INVALID_MESSAGE = "the memory request is not valid";
const ACTIVITY_ID_REUSED_MESSAGE = "the event id is already used by a different event";
const ACTIVITY_SEQUENCE_MESSAGE = "the event sequence is not the next one in this session";

/**
 * What a server without migration 0018 answers, rather than accepting an
 * acknowledgement it cannot store.
 */
const NOTIFICATION_UNSUPPORTED_MESSAGE = "notifications are not available on this server";

/**
 * The message messages (I7).
 *
 * `MESSAGE_STATE_MESSAGE` covers every status that cannot move — backwards,
 * repeated, and expired — with one honest answer: the row is not where the
 * caller asked to move it from. Which of the three it is cannot be said
 * without describing a message the caller may not own.
 */
const MESSAGES_UNSUPPORTED_MESSAGE = "messages are not available on this server";
const MESSAGE_INVALID_MESSAGE = "the message request is not valid";
const MESSAGE_STATE_MESSAGE = "the message state does not allow this change";

/**
 * The one message a server with no realtime secret produces.
 *
 * It says what is missing, because nothing here is a secret: the route cannot
 * sign a ticket without the deployment's key, and an unsigned ticket would be
 * a workspace name anyone could forge.
 */
const REALTIME_UNSUPPORTED_MESSAGE = "realtime tickets are not available on this server";

/** What a server without migration 0011 answers, rather than accepting a comment. */
const COMMENTS_UNSUPPORTED_MESSAGE = "comments are not available on this server";

/**
 * The one message the disabled fixture-session seam produces.
 *
 * It names the real sign-in because that is the path a caller should
 * take: prove control of an email address with a password or a one-time
 * code, and the API mints its own session from the stored account. This
 * seam exists only so fixtures can mint a session without a credential
 * round-trip.
 */
const FIXTURE_SESSION_DISABLED_MESSAGE =
  "fixture-session sign-in is disabled; use POST /v1/auth/sign-in with an email and password";

/** Minting is rare and deliberate: ten an hour per owner is generous. */
const CREATE_RATE_LIMIT: RateLimitConfig = { windowMs: 60 * 60 * 1000, limit: 10 };

/** Acceptance is the brute-force surface: five a minute per authenticated actor. */
const ACCEPT_RATE_LIMIT: RateLimitConfig = { windowMs: 60 * 1000, limit: 5 };

/**
 * Registration is throttled per address: one address owns at most one
 * account, so five attempts an hour bounds both enumeration probing and
 * sign-up spam without inconveniencing a real person.
 */
const REGISTER_RATE_LIMIT: RateLimitConfig = { windowMs: 60 * 60 * 1000, limit: 5 };

/** Code sends are the mail-bomb surface: five an hour per address. */
const OTP_REQUEST_RATE_LIMIT: RateLimitConfig = { windowMs: 60 * 60 * 1000, limit: 5 };

/** Reset mails are the same surface: five an hour per address. */
const RESET_REQUEST_RATE_LIMIT: RateLimitConfig = { windowMs: 60 * 60 * 1000, limit: 5 };

/**
 * Federated sign-ins are throttled per address, like sign-in itself.
 *
 * The caller holds the federation key, so this is not an anti-abuse
 * boundary against strangers — it bounds a loop in a trusted peer and
 * keeps one address from minting devices without limit.
 */
const FEDERATION_RATE_LIMIT: RateLimitConfig = { windowMs: 60 * 1000, limit: 20 };

/**
 * The one message every identity throttle produces.
 *
 * It names no route and no account state: a throttled register, a
 * throttled code send and a throttled reset request are the same answer,
 * so the 429 cannot be used to probe which addresses exist.
 */
const IDENTITY_RATE_LIMITED_MESSAGE = "too many attempts; try again later";

/** RFC 5321 caps an address at 254 characters; anything longer is not one. */
const MAX_EMAIL_LENGTH = 254;

/** Long enough for any passphrase, short enough to bound the hasher's input. */
const MAX_PASSWORD_LENGTH = 1024;

/** Display names and device labels are shared labels, not essays. */
const MAX_LABEL_LENGTH = 120;

/** The subject and the noun each purpose's mail carries; the set is closed. */
const CHALLENGE_SUBJECTS: Readonly<Record<OtpPurpose, string>> = {
  email_verification: "Verify your CodeHaven email address",
  password_reset: "Reset your CodeHaven password",
  step_up: "Your CodeHaven confirmation code",
  login: "Your CodeHaven sign-in code",
};

const CHALLENGE_NOUNS: Readonly<Record<OtpPurpose, string>> = {
  email_verification: "verification",
  password_reset: "password reset",
  step_up: "confirmation",
  login: "sign-in",
};

export type ApiServerOptions = {
  readonly ports: ApiPorts;
  readonly now?: () => Date;
  readonly nextId?: () => string;
  readonly invitationPorts?: InvitationPorts;
  readonly workspacePorts?: WorkspacePorts;
  readonly accountPorts?: AccountPorts;
  /**
   * The shared key a trusted peer presents to mint a federated session
   * (ADR-0010).
   *
   * Absent means the route answers `unsupported`, which is the same rule the
   * HMAC key follows: a deployment that has not decided who its trusted peers
   * are does not get a route that mints sessions on an assertion. It is a
   * secret, so it is never echoed, never logged, and never stored.
   */
  readonly federationKey?: string;
  /**
   * The CP3 session surface.
   *
   * Optional like the other groups, and for the same reason: a deployment that
   * has not provisioned the control-plane tables answers `unsupported` rather
   * than accepting a session it cannot store. `memberships` is required inside
   * the group because it is where the live role comes from — the service does
   * not authorize from the caller's device row.
   */
  readonly sessionPorts?: SessionPorts;
  /**
   * The comment surface.
   *
   * Optional like the others, and for the same reason: a deployment that has not
   * applied migration 0011 answers `unsupported` rather than accepting a comment
   * it cannot store. It is a group of its own rather than part of `sessionPorts`
   * because a comment resolves its anchor against the plan, the activity log and
   * the workspace's confirmed commit — three stores the session surface does not
   * own.
   */
  readonly commentPorts?: CommentPorts;
  /**
   * The presence surface.
   *
   * Optional like the others: a deployment without migration 0012 answers
   * `unsupported` rather than accepting a heartbeat it cannot store. Presence is
   * the one surface whose absence is harmless — nothing else consults it — which
   * is exactly what "may be dropped" means.
   */
  readonly presencePorts?: PresencePorts;
  /**
   * The lane-event surface (ADR-0009).
   *
   * Optional like the others: a deployment without migration 0015 answers
   * `unsupported` rather than accepting an event it cannot store. It is a group
   * of its own because ingestion and replay are a different producer and a
   * different ordering from the coordination activity log — not a view over it.
   */
  readonly laneEventPorts?: LaneEventPorts;
  /**
   * The published-snapshot surface (CP6.7).
   *
   * Optional like the others: a deployment without migration 0016 answers
   * `unsupported` rather than accepting a snapshot it cannot store.
   */
  readonly snapshotPorts?: SnapshotPorts;
  /**
   * The memory surface.
   *
   * Optional like the others: a deployment without migration 0013 answers
   * `unsupported` rather than accepting a memory it cannot store. Unlike
   * presence, memory is durable — a `501` here is a missing feature, not a
   * degraded one.
   */
  readonly memoryPorts?: MemoryPorts;
  /**
   * The notification surface.
   *
   * Optional like the others: a deployment without migration 0018 answers
   * `unsupported` rather than accepting an acknowledgement it cannot store.
   * The service is built by the composition root (see `NotificationPorts`), so
   * the drain and the memory route's producer share one activity port.
   */
  readonly notificationPorts?: NotificationPorts;
  /**
   * The message surface (I7).
   *
   * Optional like the others: a deployment without migration 0019 answers
   * `unsupported` rather than accepting a message it cannot store. A server
   * with the ports but no `realtimeSecret` also answers `unsupported`: the
   * capability is a signed credential, and a signer with no key would mint
   * tokens it cannot check.
   */
  readonly messagePorts?: MessagePorts;
  /**
   * The bounded progressive delay a refused credential sign-in sleeps.
   *
   * The account service applies `min(failures × 250ms, 2000ms)` after
   * every refusal so timing cannot separate a wrong password from an
   * unknown address. Production leaves this unset and the delay is slept
   * for real; a test injects an observer so a refusal is asserted rather
   * than waited out.
   */
  readonly authSleep?: (ms: number) => Promise<void>;
  /**
   * The key realtime tickets are signed with.
   *
   * Injected rather than read from the environment here, like every other
   * secret this server takes, so the composition root owns the key and a test
   * can hold the other end of the signature. Absent means the route answers
   * `unsupported` — see the ticket case — rather than minting an unsigned
   * ticket. It is never logged, never audited and never returned.
   */
  readonly realtimeSecret?: string;
  /**
   * The stream's timings.
   *
   * `recheckMs` is the "configured short refresh boundary" ADR-0003's deferred
   * clause names: how long a removed member may keep receiving after their
   * membership dies. Tests shorten it; production leaves it at the default.
   */
  readonly realtimeStreamConfig?: Partial<RealtimeStreamConfig>;
  readonly rateLimits?: {
    readonly create?: RateLimitConfig;
    readonly accept?: RateLimitConfig;
    readonly register?: RateLimitConfig;
    readonly otpRequest?: RateLimitConfig;
    readonly resetRequest?: RateLimitConfig;
    readonly federated?: RateLimitConfig;
  };
};

type JsonObject = Record<string, unknown>;

const sendJson = (response: ServerResponse, status: number, body: unknown): void => {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload, "utf8"),
  });
  response.end(payload);
};

const sendError = (response: ServerResponse, error: ApiError): void => {
  sendJson(response, error.status, error.body);
};

/** The path without its query string; routes never read a query. */
const pathnameOf = (request: IncomingMessage): string => {
  const url = request.url ?? "/";
  const query = url.indexOf("?");
  return query < 0 ? url : url.slice(0, query);
};

/**
 * The query string, for the one route that takes one.
 *
 * The activity cursor is a query parameter rather than a body because a replay
 * is a GET: it reads, it is safe to retry, and a client may poll it. Everything
 * else in this API is body-addressed, so this is the only caller.
 */
const queryOf = (request: IncomingMessage): URLSearchParams => {
  const url = request.url ?? "/";
  const index = url.indexOf("?");
  return new URLSearchParams(index < 0 ? "" : url.slice(index + 1));
};

/** The environment flag that re-opens the fixture-session seam; tests set it. */
const IDENTITY_HEADERS_FLAG = "CODEHAVEN_ALLOW_IDENTITY_HEADERS";

/**
 * Whether the fixture-session seam is open.
 *
 * Production never opens it, and the flag cannot be used to override that. The
 * seam trusts a request-body identity — account, credential and role read from
 * the request instead of storage — so a deployment that both sets the flag and
 * still trusts `NODE_ENV` to mean production would otherwise be an
 * unauthenticated path to every tenant. A single `production` check makes the
 * seam a test-only affordance by construction, not by the operator's memory:
 * the real path is first-party sign-in, which reads identity from storage and
 * never from the request, and closing the seam in production cannot turn that
 * real path off.
 */
const identityHeadersAllowed = (): boolean => {
  // Read in the one place the seam is opened, so no caller re-derives it and a
  // future route cannot widen the seam by re-reading only the flag.
  if (process.env.NODE_ENV === "production") {
    return false;
  }
  const value = process.env[IDENTITY_HEADERS_FLAG];
  return value !== undefined && value.length > 0;
};

/**
 * The connection's peer address, for the rate-limit key.
 *
 * `socket.remoteAddress` is the TCP peer — the honest source of a
 * connection. `x-forwarded-for` is deliberately not read: it is
 * client-controlled, so a limiter keyed on it could be stepped around by
 * rotating a header. Behind a proxy the peer is the proxy, which still
 * bounds a flood per edge; where no address is exposed at all the key
 * falls back to a constant and the email half of the key does the
 * limiting. The key is `route email address`, so a flood from many
 * addresses against one account and a flood from one address against
 * many accounts are both bounded.
 */
const clientAddressOf = (request: IncomingMessage): string =>
  request.socket.remoteAddress ?? "unknown";

/**
 * Read the body as JSON, or say that it is not JSON.
 *
 * A body over the cap is drained rather than cut off, so the client receives
 * an `invalid_request` envelope instead of a reset connection.
 */
const readJsonBody = (
  request: IncomingMessage,
): Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false }> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    let settled = false;

    const finish = (
      result: { readonly ok: true; readonly value: unknown } | { readonly ok: false },
    ) => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };

    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) {
        chunks.push(chunk);
      }
    });
    request.on("end", () => {
      if (tooLarge) {
        finish({ ok: false });
        return;
      }
      const text = Buffer.concat(chunks).toString("utf8");
      if (text.trim() === "") {
        finish({ ok: false });
        return;
      }
      try {
        finish({ ok: true, value: JSON.parse(text) });
      } catch {
        finish({ ok: false });
      }
    });
    request.on("error", () => finish({ ok: false }));
  });

/** An object with exactly the listed keys; anything else is malformed. */
const asRecord = (value: unknown, keys: readonly string[]): JsonObject | undefined => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const record = value as JsonObject;
  const actual = Object.keys(record);
  if (actual.length !== keys.length || actual.some((key) => !keys.includes(key))) {
    return undefined;
  }
  return record;
};

/**
 * An object carrying every required key and no key outside the two lists.
 *
 * The identity bodies have optional fields (`displayName`, `deviceLabel`),
 * so the exact-key check above does not fit them: an optional key that is
 * present but invalid is a malformed body, not a default.
 */
const asBoundedRecord = (
  value: unknown,
  required: readonly string[],
  optional: readonly string[],
): JsonObject | undefined => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const record = value as JsonObject;
  const allowed = [...required, ...optional];
  if (Object.keys(record).some((key) => !allowed.includes(key))) {
    return undefined;
  }
  if (required.some((key) => record[key] === undefined)) {
    return undefined;
  }
  return record;
};

/** A non-empty string within the bound; everything else is not the field. */
const boundedString = (value: unknown, maxLength: number): string | undefined =>
  typeof value === "string" && value.length >= 1 && value.length <= maxLength ? value : undefined;

/** Every listed key is either absent or a bounded non-empty string. */
const optionalLabelsValid = (record: JsonObject, keys: readonly string[]): boolean =>
  keys.every(
    (key) =>
      record[key] === undefined || boundedString(record[key], MAX_LABEL_LENGTH) !== undefined,
  );

/** The closed purpose set, as a runtime check the union cannot be forged past. */
const isOtpPurpose = (value: unknown): value is OtpPurpose =>
  value === "email_verification" ||
  value === "password_reset" ||
  value === "step_up" ||
  value === "login";

/** A code is the OTP domain's fixed-width decimal string; anything else is malformed. */
const isOtpCode = (value: unknown): value is string =>
  typeof value === "string" && value.length === OTP_LENGTH && /^[0-9]+$/.test(value);

type RegisterBody = {
  readonly email: string;
  readonly password: string;
  readonly displayName?: string;
  readonly deviceLabel?: string;
};

/**
 * The registration body.
 *
 * `deviceLabel` is validated and bounded here and then deliberately
 * dropped by the route: the `devices` row has no label column in this
 * slice, and inventing a place to keep one is a migration, not a route.
 */
const parseRegister = (value: unknown): RegisterBody | undefined => {
  const record = asBoundedRecord(value, ["email", "password"], ["displayName", "deviceLabel"]);
  if (record === undefined) {
    return undefined;
  }
  const email = boundedString(record.email, MAX_EMAIL_LENGTH);
  const password = boundedString(record.password, MAX_PASSWORD_LENGTH);
  if (email === undefined || password === undefined) {
    return undefined;
  }
  if (!optionalLabelsValid(record, ["displayName", "deviceLabel"])) {
    return undefined;
  }
  return {
    email,
    password,
    ...(typeof record.displayName === "string" ? { displayName: record.displayName } : {}),
    ...(typeof record.deviceLabel === "string" ? { deviceLabel: record.deviceLabel } : {}),
  };
};

const parseEmailCode = (
  value: unknown,
): { readonly email: string; readonly code: string } | undefined => {
  const record = asBoundedRecord(value, ["email", "code"], []);
  if (record === undefined) {
    return undefined;
  }
  const email = boundedString(record.email, MAX_EMAIL_LENGTH);
  if (email === undefined || !isOtpCode(record.code)) {
    return undefined;
  }
  return { email, code: record.code };
};

const parseSignInCredentials = (
  value: unknown,
): { readonly email: string; readonly password: string } | undefined => {
  const record = asBoundedRecord(value, ["email", "password"], []);
  if (record === undefined) {
    return undefined;
  }
  const email = boundedString(record.email, MAX_EMAIL_LENGTH);
  const password = boundedString(record.password, MAX_PASSWORD_LENGTH);
  if (email === undefined || password === undefined) {
    return undefined;
  }
  return { email, password };
};

const parseOtpRequest = (
  value: unknown,
): { readonly email: string; readonly purpose: OtpPurpose } | undefined => {
  const record = asBoundedRecord(value, ["email", "purpose"], []);
  if (record === undefined) {
    return undefined;
  }
  const email = boundedString(record.email, MAX_EMAIL_LENGTH);
  if (email === undefined || !isOtpPurpose(record.purpose)) {
    return undefined;
  }
  return { email, purpose: record.purpose };
};

const parseOtpVerify = (
  value: unknown,
): { readonly email: string; readonly code: string; readonly purpose: OtpPurpose } | undefined => {
  const record = asBoundedRecord(value, ["email", "code", "purpose"], []);
  if (record === undefined) {
    return undefined;
  }
  const email = boundedString(record.email, MAX_EMAIL_LENGTH);
  if (email === undefined || !isOtpCode(record.code) || !isOtpPurpose(record.purpose)) {
    return undefined;
  }
  return { email, code: record.code, purpose: record.purpose };
};

/**
 * The providers a federated sign-in may name (ADR-0010).
 *
 * A closed set, checked at runtime: the route does not branch on it today, and a
 * set that grows by a string nobody reviewed is how "provider" becomes a field
 * that means whatever the caller says.
 */
const FEDERATION_PROVIDERS = ["github"] as const;
type FederationProvider = (typeof FEDERATION_PROVIDERS)[number];

const isFederationProvider = (value: unknown): value is FederationProvider =>
  typeof value === "string" && (FEDERATION_PROVIDERS as readonly string[]).includes(value);

const parseFederated = (
  value: unknown,
): { readonly email: string; readonly provider: FederationProvider } | undefined => {
  const record = asBoundedRecord(value, ["email", "provider"], []);
  if (record === undefined) {
    return undefined;
  }
  const email = boundedString(record.email, MAX_EMAIL_LENGTH);
  if (email === undefined || !isFederationProvider(record.provider)) {
    return undefined;
  }
  return { email, provider: record.provider };
};

/**
 * Whether the caller presented the federation key.
 *
 * Length first, then a constant-time comparison, and neither failure says which
 * check it was: a route that distinguished "no key" from "wrong key" would tell
 * a prober whether the deployment has one at all.
 */
const federationKeyMatches = (presented: string | undefined, expected: string): boolean => {
  if (presented === undefined) return false;
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
};

/** The bearer of an `Authorization` header, or `undefined`. */
const bearerOf = (request: IncomingMessage): string | undefined => {
  const header = request.headers.authorization;
  const value = Array.isArray(header) ? header[0] : header;
  if (value === undefined || !value.startsWith("Bearer ")) return undefined;
  return value.slice("Bearer ".length);
};

const parseResetRequest = (value: unknown): { readonly email: string } | undefined => {
  const record = asBoundedRecord(value, ["email"], []);
  if (record === undefined) {
    return undefined;
  }
  const email = boundedString(record.email, MAX_EMAIL_LENGTH);
  return email === undefined ? undefined : { email };
};

const parseResetComplete = (
  value: unknown,
): { readonly email: string; readonly code: string; readonly newPassword: string } | undefined => {
  const record = asBoundedRecord(value, ["email", "code", "newPassword"], []);
  if (record === undefined) {
    return undefined;
  }
  const email = boundedString(record.email, MAX_EMAIL_LENGTH);
  const newPassword = boundedString(record.newPassword, MAX_PASSWORD_LENGTH);
  if (email === undefined || newPassword === undefined || !isOtpCode(record.code)) {
    return undefined;
  }
  return { email, code: record.code, newPassword };
};

const parseSignIn = (value: unknown): Omit<SignInInput, "deviceId"> | undefined => {
  const record = asRecord(value, ["userId", "workspaceId", "role"]);
  if (record === undefined) {
    return undefined;
  }
  const userId = userIdSchema.safeParse(record.userId);
  const workspaceId = workspaceIdSchema.safeParse(record.workspaceId);
  const role = workspaceRoleSchema.safeParse(record.role);
  if (!userId.success || !workspaceId.success || !role.success) {
    return undefined;
  }
  return { userId: userId.data, workspaceId: workspaceId.data, role: role.data };
};

const parseRefresh = (value: unknown): string | undefined => {
  const record = asRecord(value, ["refreshToken"]);
  if (record === undefined) {
    return undefined;
  }
  const token = record.refreshToken;
  if (typeof token !== "string" || token.length === 0 || token.length > 512) {
    return undefined;
  }
  return token;
};

const parseTokenBody = (value: unknown): string | undefined => {
  const record = asRecord(value, ["token"]);
  if (record === undefined) {
    return undefined;
  }
  const token = record.token;
  if (typeof token !== "string" || token.length === 0 || token.length > 512) {
    return undefined;
  }
  return token;
};

/**
 * The create body: `expiresAt` is required, `role` defaults to the least
 * privilege the matrix knows, and `maxUses` defaults to single use.
 */
const parseCreateInvitation = (
  value: unknown,
):
  | { readonly role: WorkspaceRole; readonly expiresAt: string; readonly maxUses: number }
  | undefined => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const record = value as JsonObject;
  if (Object.keys(record).some((key) => !["role", "expiresAt", "maxUses"].includes(key))) {
    return undefined;
  }
  if (typeof record.expiresAt !== "string") {
    return undefined;
  }
  let role: WorkspaceRole = "viewer";
  if (record.role !== undefined) {
    const parsed = workspaceRoleSchema.safeParse(record.role);
    if (!parsed.success) {
      return undefined;
    }
    role = parsed.data;
  }
  let maxUses = 1;
  if (record.maxUses !== undefined) {
    const uses = record.maxUses;
    if (typeof uses !== "number" || !Number.isInteger(uses) || uses < 1) {
      return undefined;
    }
    maxUses = uses;
  }
  return { role, expiresAt: record.expiresAt, maxUses };
};

const invitationIdOf = (id: string | undefined): InvitationId | undefined => {
  const parsed = id === undefined ? undefined : uuidSchema.safeParse(id);
  return parsed?.success === true ? (parsed.data as InvitationId) : undefined;
};

const workspaceIdOf = (id: string | undefined): WorkspaceId | undefined => {
  const parsed = id === undefined ? undefined : workspaceIdSchema.safeParse(id);
  return parsed?.success === true ? parsed.data : undefined;
};

/**
 * The path parameters a session route names, each validated before it reaches
 * the service.
 *
 * The router has already matched a uuid-shaped segment, so these can only fail
 * on a value that is uuid-shaped but not a valid uuid (an uppercase form, say).
 * They are still parsed rather than cast: a cast would put an unvalidated string
 * into a port call, and the ports are the boundary where that stops being
 * visible.
 */
const sessionIdOf = (matched: MatchedRoute): SessionId | undefined => {
  const raw = matched.params?.sessionId;
  const parsed = raw === undefined ? undefined : sessionIdSchema.safeParse(raw);
  return parsed?.success === true ? (parsed.data as SessionId) : undefined;
};

const laneIdOf = (matched: MatchedRoute): LaneId | undefined => {
  const raw = matched.params?.laneId;
  const parsed = raw === undefined ? undefined : laneIdSchema.safeParse(raw);
  return parsed?.success === true ? (parsed.data as LaneId) : undefined;
};

const snapshotIdOf = (matched: MatchedRoute): SnapshotId | undefined => {
  const raw = matched.params?.snapshotId;
  const parsed = raw === undefined ? undefined : snapshotIdSchema.safeParse(raw);
  return parsed?.success === true ? parsed.data : undefined;
};

const participantIdOf = (matched: MatchedRoute): UserId | undefined => {
  const raw = matched.params?.userId;
  const parsed = raw === undefined ? undefined : userIdSchema.safeParse(raw);
  return parsed?.success === true ? (parsed.data as UserId) : undefined;
};

const commentIdOf = (matched: MatchedRoute): CommentId | undefined => {
  const raw = matched.params?.commentId;
  const parsed = raw === undefined ? undefined : commentIdSchema.safeParse(raw);
  return parsed?.success === true ? (parsed.data as CommentId) : undefined;
};

/**
 * A comment body: `{ commentId, body, anchor }`.
 *
 * The anchor is passed through as `unknown` and validated by the SERVICE against
 * `commentAnchorSchema`, so there is exactly one definition of what an anchor is
 * — the contract's. This parser only establishes that the three fields are
 * present and of the right primitive type.
 */
const parseCreateCommentBody = (
  value: unknown,
):
  | { readonly commentId: CommentId; readonly body: string; readonly anchor: unknown }
  | undefined => {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const commentId = raw.commentId;
  const body = raw.body;
  if (typeof commentId !== "string" || typeof body !== "string") {
    return undefined;
  }
  const parsed = commentIdSchema.safeParse(commentId);
  if (!parsed.success) {
    return undefined;
  }
  return { commentId: parsed.data as CommentId, body, anchor: raw.anchor };
};

/**
 * A heartbeat body: `{ sessionId?, path?, ttlMs? }`, all optional.
 *
 * The fields are passed through as primitives and validated by the service
 * against the contract's schemas — one definition of what a path is, and one
 * place that decides what a ttl means.
 */
const parsePresenceBody = (
  value: unknown,
):
  | { readonly sessionId?: SessionId; readonly path?: string; readonly ttlMs?: number }
  | undefined => {
  // `{}` is the empty heartbeat — "I am here, no session, no file". A missing
  // body is not: the body reader refuses an empty one, and a malformed heartbeat
  // should be reported rather than treated as silence.
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const sessionId = raw.sessionId;
  const path = raw.path;
  const ttlMs = raw.ttlMs;
  if (sessionId !== undefined) {
    const parsed = sessionIdSchema.safeParse(sessionId);
    if (!parsed.success) {
      return undefined;
    }
  }
  if (path !== undefined && typeof path !== "string") {
    return undefined;
  }
  if (ttlMs !== undefined && typeof ttlMs !== "number") {
    return undefined;
  }
  return {
    ...(sessionId === undefined ? {} : { sessionId: sessionId as SessionId }),
    ...(path === undefined ? {} : { path }),
    ...(ttlMs === undefined ? {} : { ttlMs }),
  };
};

/** A memory id, from a body or a path segment. */
const memoryIdOf = (value: string | undefined): MemoryId | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const parsed = memoryIdSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};

/** A notification id, from the acknowledgement's path segment. */
const notificationIdOf = (value: string | undefined): NotificationId | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const parsed = notificationIdSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};

/** The cap on `removedMemoryIds`: a preview is a screen, not a store. */
const MAX_REMOVED_MEMORY_IDS = 200;

/**
 * A list of memory ids, or `undefined` for "absent" and for "not a list".
 *
 * Each element goes through `memoryIdOf`, so there is one id rule in this file.
 * The caller still has to tell absence from refusal — `undefined` covers both,
 * and only the caller knows which it asked for.
 */
const memoryIdsOf = (value: unknown): readonly MemoryId[] | undefined => {
  if (!Array.isArray(value) || value.length > MAX_REMOVED_MEMORY_IDS) {
    return undefined;
  }
  const ids = value.map((entry) => memoryIdOf(typeof entry === "string" ? entry : undefined));
  return ids.some((id) => id === undefined) ? undefined : (ids as readonly MemoryId[]);
};

/** The content a propose or a refresh body carries. */
type MemoryContentBody = {
  readonly memoryId: MemoryId;
  readonly sessionId?: SessionId;
  readonly supersedesMemoryId?: MemoryId;
  readonly scope: MemoryScope;
  readonly kind: MemoryKind;
  readonly statement: string;
  // Typed as the contract's shapes, not validated as them: the event schema
  // refuses a bad element with a message naming the field, and a second
  // validator here would be a second list of rules to keep in step.
  readonly claims: readonly MemoryClaimInput[];
  readonly anchors: readonly MemoryAnchor[];
  readonly sourceRefs: readonly MemorySourceRef[];
  readonly confidence: number;
  readonly reasonCode: string;
};

/**
 * The propose and refresh bodies.
 *
 * The arrays are checked for being arrays and nothing more: their elements are
 * the contract's business, and the event schema refuses a bad one with a message
 * that names the field. Validating them twice would mean two lists of rules to
 * keep in step, and the second one would be the one that drifts.
 */
const parseMemoryContentBody = (
  value: unknown,
  options: { readonly withSupersedes: boolean },
): MemoryContentBody | undefined => {
  const record = asBoundedRecord(
    value,
    [
      "memoryId",
      "scope",
      "kind",
      "statement",
      "claims",
      "anchors",
      "sourceRefs",
      "confidence",
      "reasonCode",
    ],
    options.withSupersedes ? ["sessionId", "supersedesMemoryId"] : ["sessionId"],
  );
  if (record === undefined) {
    return undefined;
  }
  const memoryId = memoryIdOf(typeof record.memoryId === "string" ? record.memoryId : undefined);
  const scope = memoryScopeSchema.safeParse(record.scope);
  const kind = memoryKindSchema.safeParse(record.kind);
  const statement = record.statement;
  const confidence = record.confidence;
  const reasonCode = record.reasonCode;
  if (
    memoryId === undefined ||
    !scope.success ||
    !kind.success ||
    typeof statement !== "string" ||
    typeof confidence !== "number" ||
    typeof reasonCode !== "string"
  ) {
    return undefined;
  }
  const claims = record.claims;
  const anchors = record.anchors;
  const sourceRefs = record.sourceRefs;
  if (!Array.isArray(claims) || !Array.isArray(anchors) || !Array.isArray(sourceRefs)) {
    return undefined;
  }
  const rawSessionId = record.sessionId;
  const parsedSessionId =
    rawSessionId === undefined ? undefined : sessionIdSchema.safeParse(rawSessionId);
  if (rawSessionId !== undefined && parsedSessionId?.success !== true) {
    return undefined;
  }
  const sessionId = parsedSessionId?.success === true ? parsedSessionId.data : undefined;
  const supersedes =
    record.supersedesMemoryId === undefined
      ? undefined
      : memoryIdOf(
          typeof record.supersedesMemoryId === "string" ? record.supersedesMemoryId : undefined,
        );
  if (record.supersedesMemoryId !== undefined && supersedes === undefined) {
    return undefined;
  }
  return {
    memoryId,
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(supersedes === undefined ? {} : { supersedesMemoryId: supersedes }),
    scope: scope.data,
    kind: kind.data,
    statement,
    claims: claims as readonly MemoryClaimInput[],
    anchors: anchors as readonly MemoryAnchor[],
    sourceRefs: sourceRefs as readonly MemorySourceRef[],
    confidence,
    reasonCode,
  };
};

/** The decision body: what to do with a proposal, and why. */
const parseMemoryDecisionBody = (
  value: unknown,
):
  | { readonly decision: "approve" | "reject" | "archive"; readonly reasonCode: string }
  | undefined => {
  const record = asBoundedRecord(value, ["decision", "reasonCode"], []);
  if (record === undefined) {
    return undefined;
  }
  const decision = record.decision;
  const reasonCode = record.reasonCode;
  if (decision !== "approve" && decision !== "reject" && decision !== "archive") {
    return undefined;
  }
  if (typeof reasonCode !== "string" || reasonCode.length === 0) {
    return undefined;
  }
  return { decision, reasonCode };
};

/**
 * The agent-start body.
 *
 * `freshness` is checked for shape and trusted for meaning: the caller is the
 * only party that can see its checkout, and a lie about freshness can only make
 * that caller's own agent trust a memory it should have doubted. Authorization
 * is not in this payload — it comes from the caller's membership, one layer down.
 *
 * `removedMemoryIds` is what the person struck out of the preview. It is a
 * bounded list of opaque ids and nothing else — no statement, no path, no
 * prompt — so a removal can shrink the instruction the agent is given, and
 * cannot become a second channel into it.
 */
const parseAgentStartBody = (
  value: unknown,
):
  | {
      readonly sessionId: SessionId;
      readonly laneId: LaneId;
      readonly userPrompt: string;
      readonly sessionGoal?: string;
      readonly freshness: readonly FreshnessResult[];
      readonly removedMemoryIds?: readonly MemoryId[];
    }
  | undefined => {
  const record = asBoundedRecord(
    value,
    ["sessionId", "laneId", "userPrompt", "freshness"],
    ["sessionGoal", "removedMemoryIds"],
  );
  if (record === undefined) {
    return undefined;
  }
  const sessionId = sessionIdSchema.safeParse(record.sessionId);
  const laneId = laneIdSchema.safeParse(record.laneId);
  const userPrompt = record.userPrompt;
  const freshness = record.freshness;
  if (!sessionId.success || !laneId.success || typeof userPrompt !== "string") {
    return undefined;
  }
  if (!Array.isArray(freshness)) {
    return undefined;
  }
  const sessionGoal = record.sessionGoal;
  if (sessionGoal !== undefined && typeof sessionGoal !== "string") {
    return undefined;
  }
  const removedMemoryIds = memoryIdsOf(record.removedMemoryIds);
  if (removedMemoryIds === undefined && record.removedMemoryIds !== undefined) {
    return undefined;
  }
  return {
    sessionId: sessionId.data,
    laneId: laneId.data,
    userPrompt,
    ...(sessionGoal === undefined ? {} : { sessionGoal }),
    freshness: freshness as readonly FreshnessResult[],
    ...(removedMemoryIds === undefined ? {} : { removedMemoryIds }),
  };
};

const stepIdOf = (matched: MatchedRoute): PlanStepId | undefined => {
  const raw = matched.params?.stepId;
  const parsed = raw === undefined ? undefined : planStepIdSchema.safeParse(raw);
  return parsed?.success === true ? (parsed.data as PlanStepId) : undefined;
};

/**
 * The create body: a workspace name, 1..120 characters.
 *
 * The name is a shared label, not private content, so it is the one free-text
 * field the audit trail may carry. A missing or over-long name is not a
 * workspace; there is no `conflict` case because the route mints a fresh uuid.
 */
const parseWorkspaceName = (value: unknown): string | undefined => {
  const record = asRecord(value, ["name"]);
  if (record === undefined) {
    return undefined;
  }
  const name = record.name;
  if (typeof name !== "string" || name.length < 1 || name.length > 120) {
    return undefined;
  }
  return name;
};

/**
 * The add-member body: `{ userId, role }`.
 *
 * `role` is refused when it is not one of `editor`/`commenter`/`viewer`.
 * `owner` in particular is `invalid_request` on schema grounds, not
 * preference: `workspaces.owner_user_id` names the workspace's single owner,
 * so a membership whose role is `owner` would be a second owner contradicting
 * the table. The owner is established by `createWorkspace`, never by this
 * route.
 */
const parseAddMember = (
  value: unknown,
): { readonly userId: UserId; readonly role: WorkspaceRole } | undefined => {
  const record = asRecord(value, ["userId", "role"]);
  if (record === undefined) {
    return undefined;
  }
  const userId = userIdSchema.safeParse(record.userId);
  if (!userId.success) {
    return undefined;
  }
  const role = workspaceRoleSchema.safeParse(record.role);
  if (!role.success || role.data === "owner") {
    return undefined;
  }
  return { userId: userId.data, role: role.data };
};

/** The profile body: `{ displayName }` and nothing else. */
const MAX_DISPLAY_NAME_LENGTH = 80;

const parseUpdateAccount = (value: unknown): { readonly displayName: string } | undefined => {
  const record = asRecord(value, ["displayName"]);
  if (record === undefined) {
    return undefined;
  }
  const displayName = record.displayName;
  if (typeof displayName !== "string") {
    return undefined;
  }
  // Trimmed before it is stored, and refused when the trim leaves nothing: a
  // name of spaces is a name nobody has.
  const trimmed = displayName.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_DISPLAY_NAME_LENGTH) {
    return undefined;
  }
  return { displayName: trimmed };
};

/**
 * The role-change body: `{ role }`.
 *
 * `owner` is refused for the same reason `parseAddMember` refuses it: ownership
 * is created with the workspace and is not transferable through this route. A
 * body that named it would be asking for a second owner.
 */
const parseRoleChange = (value: unknown): { readonly role: WorkspaceRole } | undefined => {
  const record = asRecord(value, ["role"]);
  if (record === undefined) {
    return undefined;
  }
  const role = workspaceRoleSchema.safeParse(record.role);
  if (!role.success || role.data === "owner") {
    return undefined;
  }
  return { role: role.data };
};

const sessionBody = (issued: IssuedTokens): JsonObject => ({
  deviceId: issued.device.deviceId,
  userId: issued.device.userId,
  // One shape for every session: a user-scoped device — one issued by
  // register's verification, sign-in or a login OTP before a workspace
  // is chosen — reports `null` rather than omitting the keys, so a
  // client parses the same body before and after `select` binds it.
  workspaceId: issued.device.workspaceId ?? null,
  role: issued.device.role ?? null,
  accessToken: issued.accessToken,
  refreshToken: issued.refreshToken,
  accessExpiresAt: issued.accessExpiresAt,
  refreshExpiresAt: issued.refreshExpiresAt,
});

const createdBody = (invitation: CreatedInvitation): JsonObject => ({
  invitationId: invitation.invitationId,
  token: invitation.token,
  role: invitation.role,
  expiresAt: invitation.expiresAt,
  maxUses: invitation.maxUses,
});

/**
 * The list projection.
 *
 * `tokenHash` is deliberately absent: a hash is a credential by another
 * name — anyone holding it can replay the invite — so the list describes
 * each invitation without the one field that could spend it.
 */
const invitationSummary = (invitation: {
  readonly invitationId: string;
  readonly createdBy: UserId;
  readonly role: WorkspaceRole;
  readonly expiresAt: string;
  readonly maxUses: number;
  readonly useCount: number;
  readonly revokedAt?: string;
  readonly acceptedAt?: string;
}): JsonObject => ({
  invitationId: invitation.invitationId,
  createdBy: invitation.createdBy,
  role: invitation.role,
  expiresAt: invitation.expiresAt,
  maxUses: invitation.maxUses,
  useCount: invitation.useCount,
  ...(invitation.revokedAt === undefined ? {} : { revokedAt: invitation.revokedAt }),
  ...(invitation.acceptedAt === undefined ? {} : { acceptedAt: invitation.acceptedAt }),
});

const UUID_SEGMENT = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const INVITATIONS_PREFIX = "/v1/invitations/";
const MEMBERS_PREFIX = "/v1/members/";
const WORKSPACES_PREFIX = "/v1/workspaces/";
const INVITATION_ACTION_TAIL = new RegExp(`^(${UUID_SEGMENT})/(revoke|regenerate)$`);
const MEMBER_TAIL = new RegExp(`^(${UUID_SEGMENT})/remove$`);
const WORKSPACE_MEMBERS_TAIL = new RegExp(`^(${UUID_SEGMENT})/members$`);
/** `/workspaces/:id/members/:userId/role` — the one member mutation with two ids. */
const WORKSPACE_MEMBER_ROLE_TAIL = new RegExp(`^(${UUID_SEGMENT})/members/(${UUID_SEGMENT})/role$`);
const WORKSPACE_SELECT_TAIL = new RegExp(`^(${UUID_SEGMENT})/select$`);
const WORKSPACE_REPOSITORY_TAIL = new RegExp(`^(${UUID_SEGMENT})/repository$`);

/**
 * Session routes, matched longest-tail first.
 *
 * A session is addressed under its workspace rather than at `/v1/sessions/:id`.
 * The nested form costs a segment and buys one property that matters: the
 * workspace id is in the path, so it is the workspace the caller claims to be
 * acting in, and a caller naming a session in a workspace they do not belong to
 * is refused before the store is asked whether that session exists. The flat
 * form would take the workspace from the caller's device row, where a mismatch
 * is silent instead of a clean refusal.
 */
const WORKSPACE_SESSIONS_TAIL = new RegExp(`^(${UUID_SEGMENT})/sessions$`);
const WORKSPACE_SESSION_TAIL = new RegExp(`^(${UUID_SEGMENT})/sessions/(${UUID_SEGMENT})$`);
const WORKSPACE_SESSION_ACTION_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/sessions/(${UUID_SEGMENT})/(end|participants|lanes)$`,
);
const WORKSPACE_SESSION_PARTICIPANT_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/sessions/(${UUID_SEGMENT})/participants/(${UUID_SEGMENT})/remove$`,
);
const WORKSPACE_SESSION_LANE_ACTION_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/sessions/(${UUID_SEGMENT})/lanes/(${UUID_SEGMENT})/(leave|status)$`,
);
const WORKSPACE_SESSION_LANE_WORKTREE_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/sessions/(${UUID_SEGMENT})/lanes/(${UUID_SEGMENT})/worktree$`,
);
/**
 * The lane-event route (ADR-0009). One tail for both methods: ingest and replay
 * address the same lane, and splitting them into two regexes would let the two
 * drift on which segments they accept.
 */
const WORKSPACE_SESSION_LANE_EVENTS_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/sessions/(${UUID_SEGMENT})/lanes/(${UUID_SEGMENT})/events$`,
);

/**
 * The snapshot routes. Two tails: a collection (`GET`, `POST`) and one action on
 * a snapshot (`review`, `apply`). The action tail is tried first, because
 * `/snapshots/<id>/review` also matches the collection prefix.
 */
const WORKSPACE_SESSION_LANE_SNAPSHOT_ACTION_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/sessions/(${UUID_SEGMENT})/lanes/(${UUID_SEGMENT})/snapshots/(${UUID_SEGMENT})/(review|apply|resolve)$`,
);
const WORKSPACE_SESSION_LANE_SNAPSHOTS_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/sessions/(${UUID_SEGMENT})/lanes/(${UUID_SEGMENT})/snapshots$`,
);

/**
 * The plan routes, longest tail first for the same reason as the lane ones:
 * `/plan/dependencies/remove` must not be read as `/plan/dependencies`.
 */
const WORKSPACE_ACTIVITY_TAIL = new RegExp(`^(${UUID_SEGMENT})/activity$`);

/**
 * Presence is a workspace-level channel, optionally narrowed to a session by a
 * query parameter rather than by a path segment. It is not a session resource:
 * "who is in this workspace" is a question that does not need a session to ask,
 * and the same route answers both.
 */
const WORKSPACE_PRESENCE_TAIL = new RegExp(`^(${UUID_SEGMENT})/presence$`);

/**
 * The notification routes.
 *
 * One tail for both: the collection and the one acknowledgement address the
 * same workspace, and the optional group keeps `/notifications/:id/read` from
 * being read as a notification whose id is the literal string "read".
 *
 * The workspace is in the path rather than taken from the caller's device row,
 * for the reason every other workspace route gives — and here it is also what
 * makes an acknowledgement name a tenant, so a row outside it is `not_found`
 * rather than a row to write through the wrong URL.
 */
const WORKSPACE_NOTIFICATION_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/notifications(?:/(${UUID_SEGMENT})/read)?$`,
);

/**
 * The message routes (I7).
 *
 * One tail for the collection and the receipt: `receipt` is a literal segment,
 * not an id, so the optional group cannot be read as a message whose id is the
 * word "receipt". The capability tail is separate because it addresses a lane,
 * not the collection: a person mints it under the lane's id, and the minted
 * token then addresses the message routes by header.
 */
const WORKSPACE_MESSAGES_TAIL = new RegExp(`^(${UUID_SEGMENT})/messages(?:/(receipt))?$`);
const WORKSPACE_LANE_CAPABILITY_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/lanes/(${UUID_SEGMENT})/capability$`,
);

/**
 * The memory routes.
 *
 * A workspace-level resource, like presence and activity: a memory may be
 * session-scoped, but "what does this workspace know" is a question that does
 * not need a session to ask. The decision and refresh tails are matched before
 * the collection, because `/memory/:memoryId/decision` must not be read as a
 * memory whose id is the literal string "decision".
 */
const WORKSPACE_MEMORY_AGENT_START_TAIL = new RegExp(`^(${UUID_SEGMENT})/memory/agent-start$`);
const WORKSPACE_MEMORY_TAIL = new RegExp(`^(${UUID_SEGMENT})/memory$`);
const WORKSPACE_MEMORY_DECISION_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/memory/(${UUID_SEGMENT})/decision$`,
);
const WORKSPACE_MEMORY_REFRESH_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/memory/(${UUID_SEGMENT})/refresh$`,
);
const WORKSPACE_EVENTS_TAIL = new RegExp(`^(${UUID_SEGMENT})/events$`);
const WORKSPACE_SESSION_PLAN_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/sessions/(${UUID_SEGMENT})/plan$`,
);
const WORKSPACE_SESSION_PLAN_STEPS_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/sessions/(${UUID_SEGMENT})/plan/steps$`,
);
const WORKSPACE_SESSION_PLAN_STEP_UPDATE_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/sessions/(${UUID_SEGMENT})/plan/steps/(${UUID_SEGMENT})/update$`,
);
const WORKSPACE_SESSION_PLAN_DEPENDENCIES_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/sessions/(${UUID_SEGMENT})/plan/dependencies$`,
);
const WORKSPACE_SESSION_PLAN_DEPENDENCIES_REMOVE_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/sessions/(${UUID_SEGMENT})/plan/dependencies/remove$`,
);

/**
 * The comment routes.
 *
 * `resolve` is matched before the collection for the same reason every other
 * tail is ordered longest-first: `/comments/:commentId/resolve` must not be read
 * as `/comments` with two segments nobody checked.
 */
const WORKSPACE_SESSION_COMMENTS_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/sessions/(${UUID_SEGMENT})/comments$`,
);
const WORKSPACE_SESSION_COMMENT_RESOLVE_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/sessions/(${UUID_SEGMENT})/comments/(${UUID_SEGMENT})/resolve$`,
);

/**
 * A matched route: the literal switch key, the workspace id when the path has
 * one, and any further path parameters.
 *
 * `params` exists because a session route names two or three things — a
 * workspace, a session, then a lane or a user — and the switch should read them
 * by name rather than slice a path it has already been handed a key for.
 */
type MatchedRoute = {
  readonly key: string;
  readonly id?: string;
  readonly params?: Readonly<Record<string, string>>;
};

/**
 * The closed set of endpoints, in one place.
 *
 * Routing stays a switch over `method path`; the parameterized routes are
 * collapsed onto literal keys here — a uuid tail becomes `:id` — so the
 * switch below never learns what a path parameter is. A path under a known
 * prefix with an unrecognized tail keeps its literal form and falls through
 * to `not_found`, which is the same answer an unknown route gets.
 */
/**
 * The stored identity, as a client reads it.
 *
 * Absent provenance is omitted rather than nulled: a row written outside the
 * confirmation route has no confirmation, and inventing one in the response
 * would make the record say something it does not know.
 */
const repositoryLinkDto = (link: StoredRepositoryLink): JsonObject => ({
  remoteUrl: link.remoteUrl,
  defaultBranch: link.defaultBranch,
  ...(link.confirmedAt === undefined ? {} : { confirmedAt: link.confirmedAt }),
  ...(link.confirmedBy === undefined ? {} : { confirmedBy: link.confirmedBy }),
  ...(link.confirmedHead === undefined ? {} : { confirmedHead: link.confirmedHead }),
});

/**
 * A repository confirmation body.
 *
 * `remoteUrl` must ALREADY be canonical. The bridge canonicalizes before the
 * value leaves the machine and the schema refuses anything that is not the
 * canonical form, so a caller that skipped that step is rejected rather than
 * having a raw — possibly credential-bearing — remote stored.
 *
 * `headCommit` is provenance, not identity: it records what the confirming
 * checkout looked like, which is what makes the record checkable later.
 */
const parseRepositoryLink = (
  value: unknown,
):
  | {
      readonly remoteUrl: string;
      readonly defaultBranch: string;
      readonly headCommit: string | null;
      readonly replace: boolean;
    }
  | undefined => {
  const record = asBoundedRecord(value, ["remoteUrl", "defaultBranch", "headCommit"], ["replace"]);
  if (record === undefined) {
    return undefined;
  }

  const remoteUrl = canonicalRemoteUrlSchema.safeParse(record.remoteUrl);
  const defaultBranch = repositoryBranchSchema.safeParse(record.defaultBranch);
  if (!remoteUrl.success || !defaultBranch.success) {
    return undefined;
  }

  const head = record.headCommit;
  if (head !== null && !repositoryCommitSchema.safeParse(head).success) {
    return undefined;
  }

  const replace = record.replace;
  if (replace !== undefined && typeof replace !== "boolean") {
    return undefined;
  }

  return {
    remoteUrl: remoteUrl.data,
    defaultBranch: defaultBranch.data,
    headCommit: head === null ? null : (head as string),
    replace: replace === true,
  };
};

/**
 * Session DTOs.
 *
 * The wire shapes carry ids, states, roles and counts — never the goal's
 * content is transformed, never a capability is invented. `goal` is included
 * because it is the one summary the session deliberately shares; it is what a
 * peer reads to know what the session is for.
 *
 * A participant is reported with `role`, mapped from the stored
 * `joinedAsRole`. The store names it for what it is — a snapshot taken when the
 * person joined — while the wire calls it what a client renders. The live
 * permission is a workspace fact the client already has from `GET /v1/me`.
 */
const sessionDto = (session: StoredSession): JsonObject => ({
  sessionId: session.sessionId,
  workspaceId: session.workspaceId,
  goal: session.goal,
  baseCommit: session.baseCommit,
  state: session.state,
  createdBy: session.createdBy,
  createdAt: session.createdAt,
  ...(session.closedAt === undefined ? {} : { closedAt: session.closedAt }),
});

const participantDto = (participant: StoredSessionParticipant): JsonObject => ({
  userId: participant.userId,
  role: participant.joinedAsRole,
  joinedAt: participant.joinedAt,
  ...(participant.removedAt === undefined ? {} : { removedAt: participant.removedAt }),
});

const sessionViewDto = (view: {
  readonly session: StoredSession;
  readonly participants: readonly StoredSessionParticipant[];
}): JsonObject => ({
  session: sessionDto(view.session),
  participants: view.participants.map(participantDto),
});

const laneDto = (lane: StoredLane): JsonObject => ({
  laneId: lane.laneId,
  sessionId: lane.sessionId,
  actorId: lane.actorId,
  providerId: lane.providerId,
  capabilities: lane.capabilities,
  // Two states, reported separately and never merged: `agentStatus` is what the
  // agent process is doing, `coordinationState` is what the coordination record
  // permits. A client that shows one number for "the lane is busy" is showing a
  // decision nobody made.
  agentStatus: lane.agentStatus,
  coordinationState: lane.coordinationState,
  joinedAt: lane.joinedAt,
  ...(lane.worktree === undefined ? {} : { worktree: lane.worktree }),
  ...(lane.leftAt === undefined ? {} : { leftAt: lane.leftAt }),
});

/**
 * A stored lane event, as the wire sees it.
 *
 * It is the envelope plus the two server facts, and nothing else: no scope ids
 * (the path names them), no provider payload, no log line. The DTO is spelled
 * out rather than spread from the row so a field added to the table cannot
 * become a field on the wire by accident.
 */
const laneEventDto = (event: LaneEventRecord): JsonObject => ({
  eventId: event.eventId,
  runId: event.runId,
  runSequence: event.runSequence,
  laneSequence: event.laneSequence,
  type: event.type,
  agentState: event.agentState,
  occurredAt: event.occurredAt,
  recordedAt: event.recordedAt,
  ...(event.detail === undefined ? {} : { detail: event.detail }),
  ...(event.browserActivity === undefined ? {} : { browserActivity: event.browserActivity }),
  ...(event.changedPaths === undefined ? {} : { changedPaths: event.changedPaths }),
});

/**
 * A lane-event refusal, as a wire error.
 *
 * A conflict is `409` with `details.reason` — the contract's closed set — so a
 * client can branch without matching prose. `forbidden` and `not_found` are the
 * ordinary answers, and a closed session is the one refusal that says what to do
 * (take a new session).
 */
const laneEventError = (reason: LaneEventRejection | "conflict", conflict?: string): ApiError => {
  switch (reason) {
    case "forbidden":
      return apiError("forbidden", FORBIDDEN_MESSAGE);
    case "not_found":
      return apiError("not_found", NOT_FOUND_MESSAGE);
    case "invalid":
      return apiError("invalid_request", LANE_EVENT_INVALID_MESSAGE);
    case "session_closed":
      return apiError("conflict", SESSION_CLOSED_MESSAGE);
    case "conflict":
      return apiError(
        "conflict",
        LANE_EVENT_CONFLICT_MESSAGE,
        conflict === undefined ? undefined : { reason: conflict },
      );
  }
};

/**
 * A snapshot refusal, as a wire error.
 *
 * A conflict is `409` with `details.reason` — the contract's closed set — so a
 * client can branch without matching prose. There is deliberately no
 * `snapshotDto`: the four cases answer through `snapshotResultSchema` and
 * `snapshotListResultSchema`, which are the wire shape, and a second mapping
 * beside them would be a second implementation that can drift.
 */
const snapshotError = (reason: SnapshotRejection | "conflict", conflict?: string): ApiError => {
  switch (reason) {
    case "forbidden":
      return apiError("forbidden", FORBIDDEN_MESSAGE);
    case "not_found":
      return apiError("not_found", NOT_FOUND_MESSAGE);
    case "invalid":
      return apiError("invalid_request", SNAPSHOT_INVALID_MESSAGE);
    case "conflict":
      return apiError(
        "conflict",
        SNAPSHOT_CONFLICT_MESSAGE,
        conflict === undefined ? undefined : { reason: conflict },
      );
  }
};

/**
 * A session refusal, as a wire error.
 *
 * `not_a_participant` and `forbidden` share one message and one status on
 * purpose: whether the caller is not in the session or merely not senior enough
 * to change it is a distinction about someone else's session, and the response
 * should not draw it.
 */
const sessionError = (reason: SessionRejection): ApiError => {
  switch (reason) {
    case "forbidden":
    case "not_a_participant":
      return apiError("forbidden", FORBIDDEN_MESSAGE);
    case "not_found":
      return apiError("not_found", NOT_FOUND_MESSAGE);
    case "conflict":
      return apiError("conflict", SESSION_CONFLICT_MESSAGE);
    case "already_exists":
      return apiError("conflict", SESSION_ALREADY_EXISTS_MESSAGE);
    case "session_closed":
      return apiError("conflict", SESSION_CLOSED_MESSAGE);
    case "invalid":
      return apiError("invalid_request", SESSION_INVALID_MESSAGE);
  }
};

/**
 * The create body: `{ sessionId, goal, baseCommit }`.
 *
 * The session id is supplied by the caller rather than minted here, matching
 * every other create in this API — a client that retries a create after a
 * dropped response gets a duplicate-key conflict instead of a second session.
 * The goal and the base commit are only checked for shape here; the domain
 * decides whether they are valid, so the rule lives in one place.
 */
const parseCreateSessionBody = (
  value: unknown,
): { sessionId: SessionId; goal: string; baseCommit: string } | undefined => {
  const record = asRecord(value, ["sessionId", "goal", "baseCommit"]);
  if (record === undefined) {
    return undefined;
  }
  const sessionId = record.sessionId;
  const goal = record.goal;
  const baseCommit = record.baseCommit;
  if (typeof sessionId !== "string" || !sessionIdSchema.safeParse(sessionId).success) {
    return undefined;
  }
  if (typeof goal !== "string" || typeof baseCommit !== "string") {
    return undefined;
  }
  return { sessionId: sessionId as SessionId, goal, baseCommit };
};

/** The participant body: `{ userId }`. There is deliberately no role field. */
const parseParticipantBody = (value: unknown): UserId | undefined => {
  const record = asRecord(value, ["userId"]);
  if (record === undefined) {
    return undefined;
  }
  const userId = record.userId;
  return typeof userId === "string" && userIdSchema.safeParse(userId).success
    ? (userId as UserId)
    : undefined;
};

/**
 * The lane body: `{ laneId, providerId, capabilities }`.
 *
 * `capabilities` is passed through untouched so the service's schema check is
 * the only one — a second, partial check here would let a shape through that
 * the service then refuses, which reads as an inconsistent API. The private-key
 * guard also belongs there, before that check, so a payload carrying a prompt is
 * refused as a private payload rather than as a malformed capability set.
 */
const parseJoinLaneBody = (
  value: unknown,
): { laneId: LaneId; providerId: string; capabilities: unknown } | undefined => {
  const record = asRecord(value, ["laneId", "providerId", "capabilities"]);
  if (record === undefined) {
    return undefined;
  }
  const laneId = record.laneId;
  const providerId = record.providerId;
  if (typeof laneId !== "string" || !laneIdSchema.safeParse(laneId).success) {
    return undefined;
  }
  if (typeof providerId !== "string") {
    return undefined;
  }
  return { laneId: laneId as LaneId, providerId, capabilities: record.capabilities };
};

/** The status body: `{ status }`, validated against the registry's closed set. */
const parseAgentStatusBody = (value: unknown): string | undefined => {
  const record = asRecord(value, ["status"]);
  if (record === undefined) {
    return undefined;
  }
  const status = record.status;
  return typeof status === "string" ? status : undefined;
};

/** The worktree body is the strict, metadata-only contract. */
const parseLaneWorktreeBody = (value: unknown) => {
  const parsed = laneWorktreeMetadataSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};

/**
 * Plan DTOs.
 *
 * A step is sent whole — including `version`. A client cannot update without it,
 * so a response that omitted it would be a dead end. `title` is caller-written
 * text and is shared on purpose: a plan is what the session's participants have
 * agreed to do, and the goal is the other half of that.
 */
const planStepDto = (step: StoredPlanStep): JsonObject => ({
  stepId: step.stepId,
  sessionId: step.sessionId,
  ordinal: step.ordinal,
  title: step.title,
  state: step.state,
  version: step.version,
  createdBy: step.createdBy,
  createdAt: step.createdAt,
  updatedAt: step.updatedAt,
  ...(step.laneId === undefined ? {} : { laneId: step.laneId }),
});

const dependencyDto = (edge: StoredStepDependency): JsonObject => ({
  stepId: edge.stepId,
  dependsOnStepId: edge.dependsOnStepId,
  createdAt: edge.createdAt,
});

const planViewDto = (view: {
  readonly steps: readonly StoredPlanStep[];
  readonly dependencies: readonly StoredStepDependency[];
}): JsonObject => ({
  steps: view.steps.map(planStepDto),
  dependencies: view.dependencies.map(dependencyDto),
});

/**
 * A plan refusal, as a wire error.
 *
 * `version_conflict` is the one that carries `details`: the row that won, so the
 * caller can reconcile instead of re-reading and guessing. That is the product
 * rule — no silent overwrite, conflicts preserve both sides — expressed as a
 * response shape rather than as a sentence in a document.
 *
 * `cycle` is a 409 rather than a 400: the request is well formed and the plan
 * genuinely refuses it. Retrying unchanged will fail identically, which is what
 * a conflict means.
 */
const planError = (reason: PlanRejection, current?: StoredPlanStep): ApiError => {
  switch (reason) {
    case "forbidden":
      return apiError("forbidden", FORBIDDEN_MESSAGE);
    case "not_found":
      return apiError("not_found", NOT_FOUND_MESSAGE);
    case "invalid":
      return apiError("invalid_request", PLAN_INVALID_MESSAGE);
    case "session_closed":
      return apiError("conflict", SESSION_CLOSED_MESSAGE);
    case "already_exists":
      return apiError("conflict", PLAN_ALREADY_EXISTS_MESSAGE);
    case "cycle":
      return apiError("conflict", PLAN_CYCLE_MESSAGE);
    case "version_conflict":
      return apiError(
        "conflict",
        PLAN_VERSION_CONFLICT_MESSAGE,
        current === undefined
          ? undefined
          : { currentVersion: current.version, step: planStepDto(current) },
      );
  }
};

/** The create body: `{ stepId, title }` plus an optional `ordinal` and `laneId`. */
const parseCreateStepBody = (
  value: unknown,
): { stepId: PlanStepId; title: string; ordinal?: number; laneId?: LaneId } | undefined => {
  const record = asBoundedRecord(value, ["stepId", "title"], ["ordinal", "laneId"]);
  if (record === undefined) {
    return undefined;
  }
  const stepId = record.stepId;
  const title = record.title;
  if (typeof stepId !== "string" || !planStepIdSchema.safeParse(stepId).success) {
    return undefined;
  }
  if (typeof title !== "string") {
    return undefined;
  }
  const ordinal = record.ordinal;
  if (ordinal !== undefined && (typeof ordinal !== "number" || !Number.isInteger(ordinal))) {
    return undefined;
  }
  const laneId = record.laneId;
  if (
    laneId !== undefined &&
    (typeof laneId !== "string" || !laneIdSchema.safeParse(laneId).success)
  ) {
    return undefined;
  }
  return {
    stepId: stepId as PlanStepId,
    title,
    ...(ordinal === undefined ? {} : { ordinal: ordinal as number }),
    ...(laneId === undefined ? {} : { laneId: laneId as LaneId }),
  };
};

/**
 * The update body: `{ expectedVersion }` plus at least one of `title`, `state`,
 * `ordinal`.
 *
 * `expectedVersion` is required and validated here only for shape. The service
 * refuses a body that changes nothing, because such a request would still bump
 * the version and invalidate every other client's token for no gain.
 */
const parseUpdateStepBody = (
  value: unknown,
): { expectedVersion: number; title?: string; state?: string; ordinal?: number } | undefined => {
  const record = asBoundedRecord(value, ["expectedVersion"], ["title", "state", "ordinal"]);
  if (record === undefined) {
    return undefined;
  }
  const expectedVersion = record.expectedVersion;
  if (typeof expectedVersion !== "number" || !Number.isInteger(expectedVersion)) {
    return undefined;
  }
  const title = record.title;
  if (title !== undefined && typeof title !== "string") {
    return undefined;
  }
  const state = record.state;
  if (state !== undefined && typeof state !== "string") {
    return undefined;
  }
  const ordinal = record.ordinal;
  if (ordinal !== undefined && (typeof ordinal !== "number" || !Number.isInteger(ordinal))) {
    return undefined;
  }
  return {
    expectedVersion,
    ...(title === undefined ? {} : { title }),
    ...(state === undefined ? {} : { state }),
    ...(ordinal === undefined ? {} : { ordinal }),
  };
};

/**
 * An activity event, as the replay route sends it.
 *
 * `payload` is forwarded whole. It is the coordination event's own payload, which
 * the contracts schema constrains to codes, canonical resource keys and one
 * bounded summary — the log never holds a prompt or a transcript, so there is
 * nothing to redact here.
 */
const activityEventDto = (event: StoredActivityEvent): JsonObject => ({
  eventId: event.eventId,
  actorId: event.actorId,
  type: event.type,
  schemaVersion: event.schemaVersion,
  workspaceSequence: event.workspaceSequence,
  payload: event.payload,
  occurredAt: event.occurredAt,
  recordedAt: event.recordedAt,
  ...(event.sessionId === undefined ? {} : { sessionId: event.sessionId }),
  ...(event.sessionSequence === undefined ? {} : { sessionSequence: event.sessionSequence }),
  ...(event.laneId === undefined ? {} : { laneId: event.laneId }),
});

/**
 * A comment as the wire carries it.
 *
 * `anchorState` is on the response, not on the stored record: it is derived from
 * the target's current shape, and a client that cached a comment needs to see
 * that the thing it was about has moved. `anchor` is echoed verbatim — including
 * the version it was written against — so the client can say "about version 3"
 * rather than "about this step".
 */
const commentDto = (view: CommentView): JsonObject => ({
  commentId: view.comment.commentId,
  sessionId: view.comment.sessionId,
  anchor: view.comment.anchor,
  anchorState: view.anchorState,
  body: view.comment.body,
  createdBy: view.comment.createdBy,
  createdAt: view.comment.createdAt,
  ...(view.comment.resolvedAt === undefined ? {} : { resolvedAt: view.comment.resolvedAt }),
  ...(view.comment.resolvedBy === undefined ? {} : { resolvedBy: view.comment.resolvedBy }),
});

/**
 * A comment refusal, as a wire error.
 *
 * `not_found` covers an absent session, an absent comment, a comment in another
 * session and an anchor that names nothing this session can see — one answer,
 * because distinguishing them would let a caller probe another session.
 */
const commentError = (reason: CommentRejection): ApiError => {
  switch (reason) {
    case "forbidden":
      return apiError("forbidden", FORBIDDEN_MESSAGE);
    case "not_found":
      return apiError("not_found", NOT_FOUND_MESSAGE);
    case "invalid":
      return apiError("invalid_request", COMMENT_INVALID_MESSAGE);
    case "already_exists":
      return apiError("conflict", COMMENT_ID_TAKEN_MESSAGE);
  }
};

/**
 * A presence lease as the wire carries it.
 *
 * `expiresAt` travels because the client needs to know when to beat again, and
 * because a lease the client cannot see expiring is a lease it will not renew.
 */
const presenceDto = (lease: PresenceLease): JsonObject => ({
  userId: lease.userId,
  seenAt: lease.seenAt,
  expiresAt: lease.expiresAt,
  ...(lease.sessionId === undefined ? {} : { sessionId: lease.sessionId }),
  ...(lease.path === undefined ? {} : { path: lease.path }),
});

/**
 * A presence refusal, as a wire error.
 *
 * `not_a_participant` travels as `403 forbidden`, the same status and code as a
 * plain permission failure, and only the message names the reason. That is the
 * house pattern, not an oversight: `session_closed` and `already_exists` are both
 * `conflict`, `not_monotonic` is a `conflict` too, and the coarse code is the
 * HTTP class while the message carries the domain reason. A client that needs the
 * distinction has it already — it holds the session and its participant list, so
 * it can answer "am I in this session" without asking the error.
 *
 * Do not restate this as a transport-level distinction. The refusal reason is
 * `not_a_participant`; the wire code is `forbidden`.
 */
const presenceError = (reason: PresenceRejection): ApiError => {
  switch (reason) {
    case "forbidden":
      return apiError("forbidden", FORBIDDEN_MESSAGE);
    case "not_found":
      return apiError("not_found", NOT_FOUND_MESSAGE);
    case "not_a_participant":
      return apiError("forbidden", PRESENCE_NOT_A_PARTICIPANT_MESSAGE);
    case "invalid":
      return apiError("invalid_request", PRESENCE_INVALID_MESSAGE);
  }
};

/**
 * A memory item as the wire carries it.
 *
 * `memoryId` rather than `id`: the row's primary key is a memory id, and a client
 * holding a plan step, a session and a memory should not have to know which one
 * `id` refers to.
 */
const memoryDto = (item: MemoryItem): JsonObject => ({
  memoryId: item.id,
  scope: item.scope,
  kind: item.kind,
  statement: item.statement,
  status: item.status,
  confidence: item.confidence,
  author: item.author,
  ...(item.proposedBy === undefined ? {} : { proposedBy: item.proposedBy }),
  sourceRefs: item.sourceRefs,
  anchors: item.anchors,
  ...(item.sessionId === undefined ? {} : { sessionId: item.sessionId }),
  ...(item.supersedesMemoryId === undefined ? {} : { supersedesMemoryId: item.supersedesMemoryId }),
  ...(item.conflictSetId === undefined ? {} : { conflictSetId: item.conflictSetId }),
  createdAt: item.createdAt,
  updatedAt: item.updatedAt,
});

/**
 * A notification as the wire carries it.
 *
 * `readAt` is `undefined` on the port and `null` on the wire, and the
 * conversion is here rather than in the adapter because the two are different
 * statements: the port says "this row has no read time", the contract says
 * "unread is a known state". `notificationSchema` is a strict object with the
 * field required-nullable, so an absent one would fail to parse rather than
 * ship a field the client has to guess at.
 *
 * Nothing else is projected: a notification carries the id of the thing to look
 * at, never its content, and the route that authorizes a read of that content
 * is a different route.
 */
const notificationDto = (row: StoredNotification): JsonObject => ({
  notificationId: row.notificationId,
  workspaceId: row.workspaceId,
  recipientId: row.recipientId,
  kind: row.kind,
  eventId: row.eventId,
  subjectId: row.subjectId,
  createdAt: row.createdAt,
  readAt: row.readAt ?? null,
});

/**
 * A memory refusal, as a wire error.
 *
 * `store_refused` splits by what the refusal means to a caller: a reused event id
 * or a sequence the log cannot accept is a conflict with the log's state, and a
 * contract violation is a bad request. Collapsing them would tell a client to fix
 * its body when it should re-read, or the reverse.
 */
const memoryError = (reason: MemoryRejection): ApiError => {
  switch (reason) {
    case "forbidden":
      return apiError("forbidden", FORBIDDEN_MESSAGE);
    case "not_found":
      return apiError("not_found", NOT_FOUND_MESSAGE);
    case "invalid":
      return apiError("invalid_request", MEMORY_INVALID_MESSAGE);
  }
};

/**
 * Any failed memory outcome, as a wire error.
 *
 * One place, because the store-refused split applies to every operation and a
 * fifth copy of the conditional is how one of them ends up mapping a contract
 * violation to `409`.
 */
const memoryFailure = (
  result:
    | { readonly reason: MemoryRejection }
    | {
        readonly reason: "store_refused";
        readonly code: MemoryStoreRejection;
        readonly message: string;
      },
): ApiError =>
  result.reason === "store_refused"
    ? memoryStoreError(result.code, result.message)
    : memoryError(result.reason);

const memoryStoreError = (code: MemoryStoreRejection, message: string): ApiError =>
  code === "event_id_reuse" ||
  code === "memory_id_reuse" ||
  code === "sequence_gap" ||
  code === "out_of_order"
    ? apiError("conflict", message)
    : apiError("invalid_request", message);

/**
 * An activity refusal, as a wire error.
 *
 * `not_monotonic` carries the number the log expected, for the same reason a plan
 * conflict carries the winning row: a producer that has fallen behind needs to
 * know how far, or it can only guess.
 */
const activityError = (reason: ActivityRejection, expected?: number): ApiError => {
  switch (reason) {
    case "forbidden":
      return apiError("forbidden", FORBIDDEN_MESSAGE);
    case "not_found":
      return apiError("not_found", NOT_FOUND_MESSAGE);
    case "invalid":
      return apiError("invalid_request", ACTIVITY_INVALID_MESSAGE);
    case "event_id_reused":
      return apiError("conflict", ACTIVITY_ID_REUSED_MESSAGE);
    case "not_monotonic":
      return apiError(
        "conflict",
        ACTIVITY_SEQUENCE_MESSAGE,
        expected === undefined ? undefined : { expected },
      );
  }
};

/**
 * A message refusal, as a wire error.
 *
 * One fixed sentence per reason and nothing else: the reason codes are
 * `forbidden`, `not_found`, `invalid` and `conflict`, and the detail of which
 * message, which lane or which body tripped the rule is exactly what a caller
 * must not be able to read out of an error.
 */
const messageError = (reason: MessageRejection): ApiError => {
  switch (reason) {
    case "forbidden":
      return apiError("forbidden", FORBIDDEN_MESSAGE);
    case "not_found":
      return apiError("not_found", NOT_FOUND_MESSAGE);
    case "invalid":
      return apiError("invalid_request", MESSAGE_INVALID_MESSAGE);
    case "conflict":
      return apiError("conflict", MESSAGE_STATE_MESSAGE);
  }
};

/**
 * The dependency body: `{ stepId, dependsOnStepId }`, for both add and remove. */ const parseDependencyBody =
  (value: unknown): { stepId: PlanStepId; dependsOnStepId: PlanStepId } | undefined => {
    const record = asRecord(value, ["stepId", "dependsOnStepId"]);
    if (record === undefined) {
      return undefined;
    }
    const stepId = record.stepId;
    const dependsOnStepId = record.dependsOnStepId;
    if (typeof stepId !== "string" || !planStepIdSchema.safeParse(stepId).success) {
      return undefined;
    }
    if (
      typeof dependsOnStepId !== "string" ||
      !planStepIdSchema.safeParse(dependsOnStepId).success
    ) {
      return undefined;
    }
    return { stepId: stepId as PlanStepId, dependsOnStepId: dependsOnStepId as PlanStepId };
  };

const matchRoute = (method: string, path: string): MatchedRoute => {
  if (path.startsWith(INVITATIONS_PREFIX)) {
    const tail = path.slice(INVITATIONS_PREFIX.length);
    if (tail === "accept" || tail === "preview") {
      return { key: `${method} /v1/invitations/${tail}` };
    }
    const action = INVITATION_ACTION_TAIL.exec(tail);
    if (action !== null && action[1] !== undefined && action[2] !== undefined) {
      return { key: `${method} /v1/invitations/:id/${action[2]}`, id: action[1] };
    }
  } else if (path.startsWith(MEMBERS_PREFIX)) {
    const member = MEMBER_TAIL.exec(path.slice(MEMBERS_PREFIX.length));
    if (member !== null && member[1] !== undefined) {
      return { key: `${method} /v1/members/:userId/remove`, id: member[1] };
    }
  } else if (path.startsWith(WORKSPACES_PREFIX)) {
    const tail = path.slice(WORKSPACES_PREFIX.length);

    // Longest tails first: `/lanes/:laneId/leave` must not be read as
    // `/sessions/:sessionId/lanes` with a trailing segment nobody checked.
    const commentResolve = WORKSPACE_SESSION_COMMENT_RESOLVE_TAIL.exec(tail);
    if (
      commentResolve?.[1] !== undefined &&
      commentResolve[2] !== undefined &&
      commentResolve[3] !== undefined
    ) {
      return {
        key: `${method} /v1/workspaces/:id/sessions/:sessionId/comments/:commentId/resolve`,
        id: commentResolve[1],
        params: { sessionId: commentResolve[2], commentId: commentResolve[3] },
      };
    }

    const commentsTail = WORKSPACE_SESSION_COMMENTS_TAIL.exec(tail);
    if (commentsTail?.[1] !== undefined && commentsTail[2] !== undefined) {
      return {
        key: `${method} /v1/workspaces/:id/sessions/:sessionId/comments`,
        id: commentsTail[1],
        params: { sessionId: commentsTail[2] },
      };
    }

    const planDependencyRemove = WORKSPACE_SESSION_PLAN_DEPENDENCIES_REMOVE_TAIL.exec(tail);
    if (planDependencyRemove?.[1] !== undefined && planDependencyRemove[2] !== undefined) {
      return {
        key: `${method} /v1/workspaces/:id/sessions/:sessionId/plan/dependencies/remove`,
        id: planDependencyRemove[1],
        params: { sessionId: planDependencyRemove[2] },
      };
    }

    const planDependency = WORKSPACE_SESSION_PLAN_DEPENDENCIES_TAIL.exec(tail);
    if (planDependency?.[1] !== undefined && planDependency[2] !== undefined) {
      return {
        key: `${method} /v1/workspaces/:id/sessions/:sessionId/plan/dependencies`,
        id: planDependency[1],
        params: { sessionId: planDependency[2] },
      };
    }

    const planStepUpdate = WORKSPACE_SESSION_PLAN_STEP_UPDATE_TAIL.exec(tail);
    if (
      planStepUpdate?.[1] !== undefined &&
      planStepUpdate[2] !== undefined &&
      planStepUpdate[3] !== undefined
    ) {
      return {
        key: `${method} /v1/workspaces/:id/sessions/:sessionId/plan/steps/:stepId/update`,
        id: planStepUpdate[1],
        params: { sessionId: planStepUpdate[2], stepId: planStepUpdate[3] },
      };
    }

    const planSteps = WORKSPACE_SESSION_PLAN_STEPS_TAIL.exec(tail);
    if (planSteps?.[1] !== undefined && planSteps[2] !== undefined) {
      return {
        key: `${method} /v1/workspaces/:id/sessions/:sessionId/plan/steps`,
        id: planSteps[1],
        params: { sessionId: planSteps[2] },
      };
    }

    const eventsTail = WORKSPACE_EVENTS_TAIL.exec(tail);
    if (eventsTail?.[1] !== undefined) {
      return { key: `${method} /v1/workspaces/:id/events`, id: eventsTail[1] };
    }

    const activityTail = WORKSPACE_ACTIVITY_TAIL.exec(tail);
    if (activityTail?.[1] !== undefined) {
      return { key: `${method} /v1/workspaces/:id/activity`, id: activityTail[1] };
    }

    const presenceTail = WORKSPACE_PRESENCE_TAIL.exec(tail);
    if (presenceTail?.[1] !== undefined) {
      return { key: `${method} /v1/workspaces/:id/presence`, id: presenceTail[1] };
    }

    const notifications = WORKSPACE_NOTIFICATION_TAIL.exec(tail);
    if (notifications?.[1] !== undefined) {
      // The acknowledgement is the only member with a second id, and it is the
      // one the switch names — a collection key here would make `/read` fall
      // through to the collection case and answer a list to a POST.
      return notifications[2] === undefined
        ? { key: `${method} /v1/workspaces/:id/notifications`, id: notifications[1] }
        : {
            key: `${method} /v1/workspaces/:id/notifications/:notificationId/read`,
            id: notifications[1],
            params: { notificationId: notifications[2] },
          };
    }

    const messages = WORKSPACE_MESSAGES_TAIL.exec(tail);
    if (messages?.[1] !== undefined) {
      // The receipt is the only member with the second segment, and it names
      // a different route: a collection key here would answer a list to a
      // `POST .../messages/receipt`.
      return messages[2] === undefined
        ? { key: `${method} /v1/workspaces/:id/messages`, id: messages[1] }
        : { key: `${method} /v1/workspaces/:id/messages/receipt`, id: messages[1] };
    }

    const laneCapability = WORKSPACE_LANE_CAPABILITY_TAIL.exec(tail);
    if (laneCapability?.[1] !== undefined && laneCapability[2] !== undefined) {
      return {
        key: `${method} /v1/workspaces/:id/lanes/:laneId/capability`,
        id: laneCapability[1],
        params: { laneId: laneCapability[2] },
      };
    }

    const memoryAgentStart = WORKSPACE_MEMORY_AGENT_START_TAIL.exec(tail);
    if (memoryAgentStart?.[1] !== undefined) {
      return { key: `${method} /v1/workspaces/:id/memory/agent-start`, id: memoryAgentStart[1] };
    }

    const memoryDecision = WORKSPACE_MEMORY_DECISION_TAIL.exec(tail);
    if (memoryDecision?.[1] !== undefined && memoryDecision[2] !== undefined) {
      return {
        key: `${method} /v1/workspaces/:id/memory/:memoryId/decision`,
        id: memoryDecision[1],
        params: { memoryId: memoryDecision[2] },
      };
    }

    const memoryRefresh = WORKSPACE_MEMORY_REFRESH_TAIL.exec(tail);
    if (memoryRefresh?.[1] !== undefined && memoryRefresh[2] !== undefined) {
      return {
        key: `${method} /v1/workspaces/:id/memory/:memoryId/refresh`,
        id: memoryRefresh[1],
        params: { memoryId: memoryRefresh[2] },
      };
    }

    const memoryTail = WORKSPACE_MEMORY_TAIL.exec(tail);
    if (memoryTail?.[1] !== undefined) {
      return { key: `${method} /v1/workspaces/:id/memory`, id: memoryTail[1] };
    }

    const planTail = WORKSPACE_SESSION_PLAN_TAIL.exec(tail);
    if (planTail?.[1] !== undefined && planTail[2] !== undefined) {
      return {
        key: `${method} /v1/workspaces/:id/sessions/:sessionId/plan`,
        id: planTail[1],
        params: { sessionId: planTail[2] },
      };
    }

    const laneAction = WORKSPACE_SESSION_LANE_ACTION_TAIL.exec(tail);
    if (
      laneAction?.[1] !== undefined &&
      laneAction[2] !== undefined &&
      laneAction[3] !== undefined &&
      laneAction[4] !== undefined
    ) {
      return {
        key: `${method} /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/${laneAction[4]}`,
        id: laneAction[1],
        params: { sessionId: laneAction[2], laneId: laneAction[3] },
      };
    }

    const laneWorktree = WORKSPACE_SESSION_LANE_WORKTREE_TAIL.exec(tail);
    if (
      laneWorktree?.[1] !== undefined &&
      laneWorktree[2] !== undefined &&
      laneWorktree[3] !== undefined
    ) {
      return {
        key: `${method} /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/worktree`,
        id: laneWorktree[1],
        params: { sessionId: laneWorktree[2], laneId: laneWorktree[3] },
      };
    }

    const laneEvents = WORKSPACE_SESSION_LANE_EVENTS_TAIL.exec(tail);
    if (
      laneEvents?.[1] !== undefined &&
      laneEvents[2] !== undefined &&
      laneEvents[3] !== undefined
    ) {
      return {
        key: `${method} /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/events`,
        id: laneEvents[1],
        params: { sessionId: laneEvents[2], laneId: laneEvents[3] },
      };
    }

    const snapshotAction = WORKSPACE_SESSION_LANE_SNAPSHOT_ACTION_TAIL.exec(tail);
    if (
      snapshotAction?.[1] !== undefined &&
      snapshotAction[2] !== undefined &&
      snapshotAction[3] !== undefined &&
      snapshotAction[4] !== undefined &&
      snapshotAction[5] !== undefined
    ) {
      return {
        key: `${method} /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots/:snapshotId/${snapshotAction[5]}`,
        id: snapshotAction[1],
        params: {
          sessionId: snapshotAction[2],
          laneId: snapshotAction[3],
          snapshotId: snapshotAction[4],
        },
      };
    }

    const snapshots = WORKSPACE_SESSION_LANE_SNAPSHOTS_TAIL.exec(tail);
    if (snapshots?.[1] !== undefined && snapshots[2] !== undefined && snapshots[3] !== undefined) {
      return {
        key: `${method} /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots`,
        id: snapshots[1],
        params: { sessionId: snapshots[2], laneId: snapshots[3] },
      };
    }

    const participant = WORKSPACE_SESSION_PARTICIPANT_TAIL.exec(tail);
    if (
      participant?.[1] !== undefined &&
      participant[2] !== undefined &&
      participant[3] !== undefined
    ) {
      return {
        key: `${method} /v1/workspaces/:id/sessions/:sessionId/participants/:userId/remove`,
        id: participant[1],
        params: { sessionId: participant[2], userId: participant[3] },
      };
    }

    const sessionAction = WORKSPACE_SESSION_ACTION_TAIL.exec(tail);
    if (
      sessionAction?.[1] !== undefined &&
      sessionAction[2] !== undefined &&
      sessionAction[3] !== undefined
    ) {
      return {
        key: `${method} /v1/workspaces/:id/sessions/:sessionId/${sessionAction[3]}`,
        id: sessionAction[1],
        params: { sessionId: sessionAction[2] },
      };
    }

    const session = WORKSPACE_SESSION_TAIL.exec(tail);
    if (session?.[1] !== undefined && session[2] !== undefined) {
      return {
        key: `${method} /v1/workspaces/:id/sessions/:sessionId`,
        id: session[1],
        params: { sessionId: session[2] },
      };
    }

    const sessions = WORKSPACE_SESSIONS_TAIL.exec(tail);
    if (sessions?.[1] !== undefined) {
      return { key: `${method} /v1/workspaces/:id/sessions`, id: sessions[1] };
    }

    // The role tail is longer than `/members`, so it is matched first — the
    // reverse order would read `/members/:userId/role` as `/members` with a
    // trailing segment nobody checked.
    const memberRole = WORKSPACE_MEMBER_ROLE_TAIL.exec(tail);
    if (memberRole !== null && memberRole[1] !== undefined && memberRole[2] !== undefined) {
      return {
        key: `${method} /v1/workspaces/:id/members/:userId/role`,
        id: memberRole[1],
        params: { userId: memberRole[2] },
      };
    }

    const members = WORKSPACE_MEMBERS_TAIL.exec(tail);
    if (members !== null && members[1] !== undefined) {
      return { key: `${method} /v1/workspaces/:id/members`, id: members[1] };
    }
    const select = WORKSPACE_SELECT_TAIL.exec(tail);
    if (select !== null && select[1] !== undefined) {
      return { key: `${method} /v1/workspaces/:id/select`, id: select[1] };
    }
    const repository = WORKSPACE_REPOSITORY_TAIL.exec(tail);
    if (repository !== null && repository[1] !== undefined) {
      return { key: `${method} /v1/workspaces/:id/repository`, id: repository[1] };
    }
  }
  return { key: `${method} ${path}` };
};

/**
 * The HTTP surface.
 *
 * Routing is a switch over `method path`: a handful of routes do not justify
 * a router, and a switch makes the closed set of endpoints visible in one
 * place. Every mutation that the action matrix covers consults `authorize`
 * before it does any work; the two invite routes an acceptor calls do not,
 * for the reason written at their cases.
 *
 * Every failure leaves as a contracts envelope, so a client parses one shape.
 */
export const createApiServer = (options: ApiServerOptions): Server => {
  const now = options.now ?? (() => new Date());
  const nextId = options.nextId ?? randomUUID;
  const realtimeSecret = options.realtimeSecret;
  const tokens = createTokenService({ port: options.ports.devices, now });
  /**
   * `authenticate` plus the one membership store this server owns.
   *
   * The actor's role is resolved from the live membership on every request, so
   * a demotion applies to the next call rather than the next sign-in. Wiring it
   * here means no route can authenticate against a different membership store
   * than the services authorize with.
   */
  const authenticateRequest = (request: IncomingMessage) =>
    authenticate(request, { tokens, memberships: options.ports.memberships });
  const sessions = createSessionService({
    devices: options.ports.devices,
    memberships: options.ports.memberships,
    tokens,
    now,
  });

  const invitationPorts = options.invitationPorts;
  const invitationServices =
    invitationPorts === undefined
      ? undefined
      : {
          invitations: createInvitationService({
            invitations: invitationPorts.invitations,
            memberships: invitationPorts.membershipWrites,
            repositoryLinks: invitationPorts.repositoryLinks,
            now,
            nextId,
          }),
          audit: createAuditRecorder({ port: invitationPorts.audit, now, nextId }),
        };
  const sessionPorts = options.sessionPorts;
  const sessionServices =
    sessionPorts === undefined
      ? undefined
      : createCollaborationSessionService({
          sessions: sessionPorts.sessions,
          lanes: sessionPorts.lanes,
          memberships: sessionPorts.memberships,
          audit: createAuditRecorder({ port: sessionPorts.audit, now, nextId }),
          now,
        });

  const planServices =
    sessionPorts === undefined
      ? undefined
      : createCollaborationPlanService({
          plan: sessionPorts.plan,
          sessions: sessionPorts.sessions,
          memberships: sessionPorts.memberships,
          now,
        });

  const activityServices =
    sessionPorts === undefined
      ? undefined
      : createCollaborationActivityService({
          activity: sessionPorts.activity,
          sessions: sessionPorts.sessions,
          lanes: sessionPorts.lanes,
          memberships: sessionPorts.memberships,
        });

  const commentPorts = options.commentPorts;
  const commentServices =
    commentPorts === undefined
      ? undefined
      : createCollaborationCommentService({ ...commentPorts, now });

  const presencePorts = options.presencePorts;
  const presenceServices =
    presencePorts === undefined
      ? undefined
      : createCollaborationPresenceService({ ...presencePorts, now });

  const laneEventPorts = options.laneEventPorts;
  const laneEventServices =
    laneEventPorts === undefined
      ? undefined
      : createLaneEventService({
          laneEvents: laneEventPorts.laneEvents,
          sessions: laneEventPorts.sessions,
          lanes: laneEventPorts.lanes,
          memberships: laneEventPorts.memberships,
        });

  const snapshotPorts = options.snapshotPorts;
  const snapshotServices =
    snapshotPorts === undefined
      ? undefined
      : createSnapshotService({
          snapshots: snapshotPorts.snapshots,
          sessions: snapshotPorts.sessions,
          lanes: snapshotPorts.lanes,
          memberships: snapshotPorts.memberships,
          audit: createAuditRecorder({ port: snapshotPorts.audit, now, nextId }),
        });

  const memoryPorts = options.memoryPorts;
  const memoryServices =
    memoryPorts === undefined ? undefined : createCollaborationMemoryService(memoryPorts);

  // The consumer arrives built, because its `activity` must be the SAME
  // instance the memory route publishes through — two instances would drain a
  // queue nobody fills. The recorder beside it is built here, from the port the
  // group carries, so every audit row goes through one `nextId`.
  const notificationPorts = options.notificationPorts;
  const notificationServices =
    notificationPorts === undefined
      ? undefined
      : {
          service: notificationPorts.service,
          audit: createAuditRecorder({ port: notificationPorts.audit, now, nextId }),
        };

  // The message service is built here rather than arriving built like the
  // notification consumer, because it signs lane capabilities: the secret is
  // the deployment's realtime key and the clock is the server's, and a service
  // minted beside a different key would verify against nothing. Without a
  // secret the group is inert — an unsigned capability is a forgeable one.
  const messagePorts = options.messagePorts;
  const messageServices =
    messagePorts === undefined || realtimeSecret === undefined
      ? undefined
      : createMessageService({
          messages: messagePorts.messages,
          activity: messagePorts.activity,
          memberships: messagePorts.memberships,
          lanes: messagePorts.lanes,
          secret: realtimeSecret,
          now,
          nextId,
        });

  // The stream needs the log to read and the membership store to re-check. It
  // also needs the signing key, because the only credential it accepts is a
  // ticket — and a server without a key cannot verify one.
  const realtimeStream =
    sessionPorts === undefined || realtimeSecret === undefined
      ? undefined
      : createRealtimeStream({
          activity: sessionPorts.activity,
          memberships: sessionPorts.memberships,
          serialize: activityEventDto,
          // Absent when the deployment has no lane-event port; the stream then
          // announces `lanes: false` and the client keeps its own reads.
          ...(laneEventPorts === undefined ? {} : { laneTail: laneEventPorts.laneEvents }),
          ...(options.realtimeStreamConfig === undefined
            ? {}
            : { config: options.realtimeStreamConfig }),
        });

  /**
   * The preamble every session route shares: the surface is wired, the caller
   * is authenticated, and the path names a valid workspace.
   *
   * It returns the narrowed service rather than letting each case re-check
   * `sessionServices !== undefined`, which is the sort of repeated guard that
   * eventually gets dropped from one case.
   *
   * It deliberately does NOT authorize. The service does, against the caller's
   * live membership, and a second check here is how the two copies drift apart —
   * the route would be authorizing from the actor's role while the service
   * authorizes from the membership it resolves for itself.
   */
  const sessionCaller = async (
    request: IncomingMessage,
    matched: MatchedRoute,
  ): Promise<
    | {
        readonly ok: true;
        readonly services: NonNullable<typeof sessionServices>;
        readonly plan: NonNullable<typeof planServices>;
        readonly activity: NonNullable<typeof activityServices>;
        readonly actorUserId: UserId;
        readonly workspaceId: WorkspaceId;
      }
    | { readonly ok: false; readonly response: ApiError }
  > => {
    if (
      sessionServices === undefined ||
      planServices === undefined ||
      activityServices === undefined
    ) {
      return {
        ok: false,
        response: apiError("unsupported", "sessions are not available on this server"),
      };
    }
    const auth = await authenticateRequest(request);
    if (!auth.ok) {
      return { ok: false, response: auth.response };
    }
    const workspaceId = workspaceIdOf(matched.id);
    if (workspaceId === undefined) {
      return {
        ok: false,
        response: apiError("invalid_request", "the workspace id is not valid"),
      };
    }
    return {
      ok: true,
      services: sessionServices,
      plan: planServices,
      activity: activityServices,
      actorUserId: auth.actor.userId,
      workspaceId,
    };
  };

  /**
   * The preamble the comment routes share.
   *
   * Authenticates and resolves the two path ids; it does NOT authorize. The
   * service authorizes against the caller's live membership, so a second check
   * here would be a second copy of the rule — and the one in the route would be
   * reading a role the service resolves for itself.
   */
  const commentCaller = async (
    request: IncomingMessage,
    matched: MatchedRoute,
  ): Promise<
    | {
        readonly ok: true;
        readonly service: NonNullable<typeof commentServices>;
        readonly actorUserId: UserId;
        readonly workspaceId: WorkspaceId;
        readonly sessionId: SessionId;
      }
    | { readonly ok: false; readonly response: ApiError }
  > => {
    if (commentServices === undefined) {
      return { ok: false, response: apiError("unsupported", COMMENTS_UNSUPPORTED_MESSAGE) };
    }
    const auth = await authenticateRequest(request);
    if (!auth.ok) {
      return { ok: false, response: auth.response };
    }
    const workspaceId = workspaceIdOf(matched.id);
    const sessionId = sessionIdOf(matched);
    if (workspaceId === undefined || sessionId === undefined) {
      return {
        ok: false,
        response: apiError("invalid_request", "the session id is not valid"),
      };
    }
    return {
      ok: true,
      service: commentServices,
      actorUserId: auth.actor.userId,
      workspaceId,
      sessionId,
    };
  };

  /**
   * The preamble the presence routes share.
   *
   * Authenticates and resolves the workspace; it does NOT authorize. The service
   * checks `workspace.read` and, for a session channel, that the caller is a live
   * participant — against the membership row, not against the device.
   */
  const presenceCaller = async (
    request: IncomingMessage,
    matched: MatchedRoute,
  ): Promise<
    | {
        readonly ok: true;
        readonly service: NonNullable<typeof presenceServices>;
        readonly actorUserId: UserId;
        readonly workspaceId: WorkspaceId;
      }
    | { readonly ok: false; readonly response: ApiError }
  > => {
    if (presenceServices === undefined) {
      return { ok: false, response: apiError("unsupported", PRESENCE_UNSUPPORTED_MESSAGE) };
    }
    const auth = await authenticateRequest(request);
    if (!auth.ok) {
      return { ok: false, response: auth.response };
    }
    const workspaceId = workspaceIdOf(matched.id);
    if (workspaceId === undefined) {
      return {
        ok: false,
        response: apiError("invalid_request", "the workspace id is not valid"),
      };
    }
    return { ok: true, service: presenceServices, actorUserId: auth.actor.userId, workspaceId };
  };

  /**
   * The preamble the lane-event routes share.
   *
   * Authenticates and resolves all three path ids; it does NOT authorize. The
   * service authorizes against the caller's live membership, proves the session
   * and lane belong to the workspace and to each other, and — for ingestion —
   * that the caller is the lane's actor and a live participant.
   */
  const laneEventCaller = async (
    request: IncomingMessage,
    matched: MatchedRoute,
  ): Promise<
    | {
        readonly ok: true;
        readonly service: NonNullable<typeof laneEventServices>;
        readonly actorUserId: UserId;
        readonly workspaceId: WorkspaceId;
        readonly sessionId: SessionId;
        readonly laneId: LaneId;
      }
    | { readonly ok: false; readonly response: ApiError }
  > => {
    if (laneEventServices === undefined) {
      return { ok: false, response: apiError("unsupported", LANE_EVENT_UNSUPPORTED_MESSAGE) };
    }
    const auth = await authenticateRequest(request);
    if (!auth.ok) {
      return { ok: false, response: auth.response };
    }
    const workspaceId = workspaceIdOf(matched.id);
    const sessionId = sessionIdOf(matched);
    const laneId = laneIdOf(matched);
    if (workspaceId === undefined || sessionId === undefined || laneId === undefined) {
      return {
        ok: false,
        response: apiError("invalid_request", LANE_EVENT_INVALID_MESSAGE),
      };
    }
    return {
      ok: true,
      service: laneEventServices,
      actorUserId: auth.actor.userId,
      workspaceId,
      sessionId,
      laneId,
    };
  };

  /**
   * The preamble the snapshot routes share.
   *
   * Authenticates and resolves all three path ids; it does NOT authorize. The
   * service authorizes against the caller's live membership and proves the
   * session and lane belong to the workspace and to each other.
   */
  const snapshotCaller = async (
    request: IncomingMessage,
    matched: MatchedRoute,
  ): Promise<
    | {
        readonly ok: true;
        readonly service: NonNullable<typeof snapshotServices>;
        readonly actorUserId: UserId;
        readonly deviceId: DeviceId;
        readonly workspaceId: WorkspaceId;
        readonly sessionId: SessionId;
        readonly laneId: LaneId;
      }
    | { readonly ok: false; readonly response: ApiError }
  > => {
    if (snapshotServices === undefined) {
      return { ok: false, response: apiError("unsupported", SNAPSHOT_UNSUPPORTED_MESSAGE) };
    }
    const auth = await authenticateRequest(request);
    if (!auth.ok) {
      return { ok: false, response: auth.response };
    }
    const workspaceId = workspaceIdOf(matched.id);
    const sessionId = sessionIdOf(matched);
    const laneId = laneIdOf(matched);
    if (workspaceId === undefined || sessionId === undefined || laneId === undefined) {
      return { ok: false, response: apiError("invalid_request", SNAPSHOT_INVALID_MESSAGE) };
    }
    return {
      ok: true,
      service: snapshotServices,
      actorUserId: auth.actor.userId,
      deviceId: auth.deviceId,
      workspaceId,
      sessionId,
      laneId,
    };
  };

  /**
   * The preamble the memory routes share.
   *
   * Authenticates and resolves the workspace; it does NOT authorize. The service
   * resolves the live membership and asks `createRoleMemoryPolicy`, so the
   * decision is made against the caller's role now rather than against anything
   * the token carried when it was issued.
   */
  const memoryCaller = async (
    request: IncomingMessage,
    matched: MatchedRoute,
  ): Promise<
    | {
        readonly ok: true;
        readonly service: NonNullable<typeof memoryServices>;
        readonly actorUserId: UserId;
        readonly workspaceId: WorkspaceId;
      }
    | { readonly ok: false; readonly response: ApiError }
  > => {
    if (memoryServices === undefined) {
      return { ok: false, response: apiError("unsupported", MEMORY_UNSUPPORTED_MESSAGE) };
    }
    const auth = await authenticateRequest(request);
    if (!auth.ok) {
      return { ok: false, response: auth.response };
    }
    const workspaceId = workspaceIdOf(matched.id);
    if (workspaceId === undefined) {
      return {
        ok: false,
        response: apiError("invalid_request", "the workspace id is not valid"),
      };
    }
    return { ok: true, service: memoryServices, actorUserId: auth.actor.userId, workspaceId };
  };

  /**
   * The preamble both notification routes share.
   *
   * It DOES authorize, unlike the callers above, and the action is
   * `activity.read` against `kind: "activity"`. That is not a shortcut: a
   * notification is delivered from this workspace's activity log, so the
   * question is "may this person read this workspace's activity", which is
   * membership. There is deliberately no `notification.read` action and no
   * `notification` resource kind — `authorize` validates the kind against the
   * contracts' `AUTHORIZABLE_RESOURCE_KINDS`, so a new one is a contracts
   * change with a wider blast radius than this route needs.
   *
   * The per-person narrowing is not the matrix's job and must not be pushed
   * into it: it is the recipient predicate in the query and in the table's
   * policies. `authorize` answers "may you read here", the store answers "is
   * this yours", and the second route test is what holds the second half.
   */
  const notificationCaller = async (
    request: IncomingMessage,
    matched: MatchedRoute,
  ): Promise<
    | {
        readonly ok: true;
        readonly service: NonNullable<typeof notificationServices>["service"];
        readonly audit: NonNullable<typeof notificationServices>["audit"];
        readonly actorUserId: UserId;
        readonly workspaceId: WorkspaceId;
      }
    | { readonly ok: false; readonly response: ApiError }
  > => {
    if (notificationServices === undefined) {
      return {
        ok: false,
        response: apiError("unsupported", NOTIFICATION_UNSUPPORTED_MESSAGE),
      };
    }
    const auth = await authenticateRequest(request);
    if (!auth.ok) {
      return { ok: false, response: auth.response };
    }
    const workspaceId = workspaceIdOf(matched.id);
    if (workspaceId === undefined) {
      return {
        ok: false,
        response: apiError("invalid_request", "the workspace id is not valid"),
      };
    }
    const decision = authorize(auth.actor, "activity.read", { kind: "activity", workspaceId });
    if (!decision.allowed) {
      return { ok: false, response: apiError("forbidden", FORBIDDEN_MESSAGE) };
    }
    return {
      ok: true,
      service: notificationServices.service,
      audit: notificationServices.audit,
      actorUserId: auth.actor.userId,
      workspaceId,
    };
  };

  /**
   * The preamble the three message routes share.
   *
   * It resolves WHO is asking but does not authorize WHAT they may do: the
   * service authorizes a person against the live membership and a lane against
   * the lane's continued existence, and a second copy of either rule here is
   * how the two drift apart.
   *
   * The two credential kinds never mix. `X-Codehaven-lane-capability` speaks
   * for a lane and only a lane; a person's token is in `Authorization` alone.
   * When the capability header is present it is the credential this route
   * answers to — falling through to the bearer token on a failed capability
   * would let one lane's refusal be answered with another caller's authority.
   * A rejected capability leaves through the same fixed `forbidden` whichever
   * check failed (a bad signature, a lapsed expiry, a foreign workspace, a
   * deleted lane), and the path's workspace, not the token's claim, is what
   * the credential is checked against: a capability does not get to move the
   * URL it is presented at.
   */
  const messageCaller = async (
    request: IncomingMessage,
    matched: MatchedRoute,
  ): Promise<
    | {
        readonly ok: true;
        readonly service: NonNullable<typeof messageServices>;
        readonly caller: MessageCaller;
        readonly workspaceId: WorkspaceId;
      }
    | { readonly ok: false; readonly response: ApiError }
  > => {
    if (messageServices === undefined) {
      return {
        ok: false,
        response: apiError("unsupported", MESSAGES_UNSUPPORTED_MESSAGE),
      };
    }
    const workspaceId = workspaceIdOf(matched.id);
    if (workspaceId === undefined) {
      return {
        ok: false,
        response: apiError("invalid_request", "the workspace id is not valid"),
      };
    }
    const header = request.headers["x-codehaven-lane-capability"];
    if (typeof header === "string" && header.length > 0) {
      const verified = await messageServices.verifyCapability({ token: header, workspaceId });
      if (!verified.ok) {
        return { ok: false, response: apiError("forbidden", FORBIDDEN_MESSAGE) };
      }
      return {
        ok: true,
        service: messageServices,
        caller: { kind: "lane", laneId: verified.laneId },
        workspaceId,
      };
    }
    const auth = await authenticateRequest(request);
    if (!auth.ok) {
      return { ok: false, response: auth.response };
    }
    return {
      ok: true,
      service: messageServices,
      caller: { kind: "person", userId: auth.actor.userId },
      workspaceId,
    };
  };

  const accountPorts = options.accountPorts;
  const federationKey = options.federationKey;
  const accountService =
    accountPorts === undefined
      ? undefined
      : createAccountService({
          accounts: accountPorts.accounts,
          credentials: accountPorts.credentials,
          challenges: accountPorts.challenges,
          // The composition root chooses the hasher: Argon2id at the
          // OWASP parameters with a per-password salt. It is not a port
          // and has no override — registration and reset both write
          // through this one hasher.
          passwords: createArgon2Hasher(),
          email: accountPorts.email,
          now,
          hmacKey: accountPorts.hmacKey,
          // The bounded progressive delay is slept for real in
          // production; a test injects an observer (see `authSleep`).
          ...(options.authSleep === undefined ? {} : { sleep: options.authSleep }),
        });
  const workspacePorts = options.workspacePorts;
  const workspaceAudit =
    workspacePorts === undefined
      ? undefined
      : createAuditRecorder({ port: workspacePorts.audit, now, nextId });
  const createLimiter = createRateLimiter({
    ...(options.rateLimits?.create ?? CREATE_RATE_LIMIT),
    now: () => now().getTime(),
  });
  const acceptLimiter = createRateLimiter({
    ...(options.rateLimits?.accept ?? ACCEPT_RATE_LIMIT),
    now: () => now().getTime(),
  });
  const registerLimiter = createRateLimiter({
    ...(options.rateLimits?.register ?? REGISTER_RATE_LIMIT),
    now: () => now().getTime(),
  });
  const otpRequestLimiter = createRateLimiter({
    ...(options.rateLimits?.otpRequest ?? OTP_REQUEST_RATE_LIMIT),
    now: () => now().getTime(),
  });
  const resetRequestLimiter = createRateLimiter({
    ...(options.rateLimits?.resetRequest ?? RESET_REQUEST_RATE_LIMIT),
    now: () => now().getTime(),
  });
  const federatedLimiter = createRateLimiter({
    ...(options.rateLimits?.federated ?? FEDERATION_RATE_LIMIT),
    now: () => now().getTime(),
  });

  /**
   * Mint a user-scoped session for a proved account.
   *
   * No workspace and no role are bound: the device names neither until
   * `POST /v1/workspaces/:id/select` binds it against a live membership,
   * so a session minted here fails closed on every workspace-scoped
   * action until the caller chooses a workspace. This is the one place
   * the first-party routes turn a proved identity into a device.
   */
  const issueUserSession = async (userId: UserId): Promise<IssuedTokens> =>
    tokens.issue({ deviceId: nextId() as DeviceId, userId });

  /**
   * Issue and deliver a challenge for a purpose the account service has
   * no entry point for.
   *
   * The service's request methods are purpose-specific — `register`
   * issues the `email_verification` challenge and
   * `requestPasswordReset` the reset one — so the purposes they do not
   * cover (`login`, `step_up`, and a re-sent verification) compose the
   * same three ports here: look the account up, issue through the
   * challenge port, deliver through the email port. An address with no
   * account gets no challenge and no mail, and the caller cannot tell
   * from the response which happened.
   */
  const requestChallenge = async (normalizedEmail: string, purpose: OtpPurpose): Promise<void> => {
    if (accountPorts === undefined) {
      return;
    }
    const account = await accountPorts.accounts.findByNormalizedEmail(normalizedEmail);
    if (account === undefined) {
      return;
    }
    const issued = await accountPorts.challenges.issue({
      normalizedEmail,
      purpose,
      userId: account.userId,
      now,
      hmacKey: accountPorts.hmacKey,
    });
    // The delivery port is the only place the code goes: not a log, not
    // an audit payload, not a response body.
    await accountPorts.email.send({
      to: normalizedEmail,
      subject: CHALLENGE_SUBJECTS[purpose],
      body: `Your CodeHaven ${CHALLENGE_NOUNS[purpose]} code is ${issued.code}. It expires in 10 minutes. If you did not request this code, you can ignore this email.`,
    });
  };

  const route = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const method = request.method ?? "GET";
    const path = pathnameOf(request);
    const matched = matchRoute(method, path);

    switch (matched.key) {
      case "POST /v1/auth/register": {
        // The real path: the caller proves control of an email address
        // with a password, the account is created unverified, and the
        // verification code travels only through the delivery port.
        if (accountService === undefined) {
          sendError(response, apiError("unsupported", "accounts are not available on this server"));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseRegister(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", "the registration body is not valid"));
          return;
        }
        const normalizedEmail = normalizeEmail(parsed.email);
        if (!registerLimiter.check(`register ${normalizedEmail} ${clientAddressOf(request)}`)) {
          sendError(response, apiError("rate_limited", IDENTITY_RATE_LIMITED_MESSAGE));
          return;
        }
        const result = await accountService.register({
          email: parsed.email,
          password: parsed.password,
          ...(parsed.displayName === undefined ? {} : { displayName: parsed.displayName }),
        });
        if (result.status === "rejected" && result.code !== "email-taken") {
          // A malformed address and a weak password are the caller's own
          // errors and say nothing about any account, so they may be named.
          sendError(response, apiError("invalid_request", "the registration request is not valid"));
          return;
        }
        // `email-taken` is collapsed into the same envelope as a fresh
        // registration, deliberately: a response that distinguished them
        // would tell anyone which addresses have accounts. The service
        // refuses to add further detail and creates no second account,
        // and the route refuses to leak the one detail it holds.
        sendJson(response, 201, { registered: true });
        return;
      }

      case "POST /v1/auth/email/verify": {
        if (accountService === undefined) {
          sendError(response, apiError("unsupported", "accounts are not available on this server"));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseEmailCode(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", "the verification body is not valid"));
          return;
        }
        const result = await accountService.verifyEmail(parsed);
        if (result.status === "rejected") {
          // Wrong, expired, reused and attempt-exhausted codes share this
          // one response, so the endpoint is not an oracle for a code or
          // for whether an address has an account.
          sendError(response, unauthorized());
          return;
        }
        // A user-scoped session: no workspace, no role, until the caller
        // selects one against a live membership.
        sendJson(response, 200, sessionBody(await issueUserSession(result.account.userId)));
        return;
      }

      case "POST /v1/auth/sign-in": {
        // The real path: the caller proves control of an email address
        // with a password, and the API reads the account, the credential
        // and the verification state from storage. Nothing in the body
        // names a user, a workspace or a role — those come from the
        // stored account and the stored membership, never from the
        // request.
        if (accountService === undefined) {
          sendError(response, apiError("unsupported", "accounts are not available on this server"));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseSignInCredentials(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", "the sign-in body is not valid"));
          return;
        }
        const result = await accountService.signIn({
          ...parsed,
          address: clientAddressOf(request),
        });
        if (result.status === "rejected") {
          // One code for everything: unknown email, wrong password,
          // unverified account, locked account and a throttled address
          // all leave through this door with this envelope, after the
          // service's bounded delay, so neither the body nor the status
          // distinguishes them.
          sendError(response, unauthorized());
          return;
        }
        sendJson(response, 200, sessionBody(await issueUserSession(result.account.userId)));
        return;
      }

      case "POST /v1/auth/federated": {
        // ADR-0010: a session minted on a peer's assertion that a provider
        // confirmed an address. The shared key is the whole authorization —
        // there is no user token to read and no membership to check, because
        // the caller is asserting an identity rather than acting as one.
        if (accountService === undefined || federationKey === undefined) {
          // No key configured means no federation, the same convention as the
          // OTP HMAC key: no half-feature, and no default anyone could know.
          sendError(
            response,
            apiError("unsupported", "federated sign-in is not available on this server"),
          );
          return;
        }
        if (!federationKeyMatches(bearerOf(request), federationKey)) {
          // No key, a short key and a wrong key leave through one door. The
          // key never appears in the response, and the failure does not say
          // whether the deployment has one at all.
          sendError(response, unauthorized());
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseFederated(body.value);
        if (parsed === undefined) {
          sendError(
            response,
            apiError("invalid_request", "the federated sign-in body is not valid"),
          );
          return;
        }
        // Keyed by address rather than by caller: the caller is always the
        // same trusted peer, so keying by it would rate-limit the BFF and
        // never the address.
        if (
          !federatedLimiter.check(`federated ${normalizeEmail(parsed.email)} ${parsed.provider}`)
        ) {
          sendError(response, apiError("rate_limited", IDENTITY_RATE_LIMITED_MESSAGE));
          return;
        }
        const result = await accountService.federate({ email: parsed.email });
        if (result.status === "rejected") {
          if (result.code === "credential-exists") {
            // The account-takeover guard, and the one refusal that is worth
            // naming: the address has a password, so a provider assertion is
            // not enough to enter it. Anything else is the caller's own
            // malformed input and says nothing about any account.
            sendError(
              response,
              apiError("conflict", "this address already has a password; sign in with it"),
            );
            return;
          }
          sendError(
            response,
            apiError("invalid_request", "the federated sign-in body is not valid"),
          );
          return;
        }
        // Byte-identical to a password sign-in's answer: the BFF cannot tell
        // the two apart afterwards, which is the point.
        sendJson(response, 200, sessionBody(await issueUserSession(result.account.userId)));
        return;
      }

      case "POST /v1/auth/otp/request": {
        if (accountService === undefined || accountPorts === undefined) {
          sendError(response, apiError("unsupported", "accounts are not available on this server"));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseOtpRequest(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", "the code request body is not valid"));
          return;
        }
        const normalizedEmail = normalizeEmail(parsed.email);
        if (
          !otpRequestLimiter.check(`otp.request ${normalizedEmail} ${clientAddressOf(request)}`)
        ) {
          sendError(response, apiError("rate_limited", IDENTITY_RATE_LIMITED_MESSAGE));
          return;
        }
        if (parsed.purpose === "password_reset") {
          // The service owns the reset request: it issues the challenge
          // and delivers it, and answers `ok` for an address with no
          // account without mailing anything.
          await accountService.requestPasswordReset({ email: parsed.email });
        } else {
          await requestChallenge(normalizedEmail, parsed.purpose);
        }
        // One envelope for every outcome — a real address and an unknown
        // one are the same answer — so the endpoint cannot be used to
        // enumerate accounts.
        sendJson(response, 200, { requested: true });
        return;
      }

      case "POST /v1/auth/otp/verify": {
        if (accountService === undefined || accountPorts === undefined) {
          sendError(response, apiError("unsupported", "accounts are not available on this server"));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseOtpVerify(body.value);
        if (parsed === undefined) {
          sendError(
            response,
            apiError("invalid_request", "the code verification body is not valid"),
          );
          return;
        }
        if (parsed.purpose === "email_verification") {
          // The service's own verify: it consumes the challenge and marks
          // the address verified, and its one `rejected` covers wrong,
          // expired, reused and exhausted codes alike.
          const result = await accountService.verifyEmail({
            email: parsed.email,
            code: parsed.code,
          });
          if (result.status === "rejected") {
            sendError(response, unauthorized());
            return;
          }
          sendJson(response, 200, sessionBody(await issueUserSession(result.account.userId)));
          return;
        }
        const normalizedEmail = normalizeEmail(parsed.email);
        const outcome = await accountPorts.challenges.consume({
          normalizedEmail,
          purpose: parsed.purpose,
          code: parsed.code,
          now,
          hmacKey: accountPorts.hmacKey,
        });
        if (outcome.status === "rejected") {
          // The same one response every other verification failure gets:
          // wrong, expired, reused, exhausted, and a code presented under
          // the wrong purpose are all this.
          sendError(response, unauthorized());
          return;
        }
        if (parsed.purpose !== "login") {
          // `step_up` — and a reset code verified here rather than through
          // the complete route — proves possession of the mailbox and
          // nothing more: no session is minted.
          sendJson(response, 200, { verified: true });
          return;
        }
        // Passwordless login: the consumed challenge proved control of
        // the mailbox, and the account behind it must be verified and
        // unlocked — the same gates password sign-in applies, answered
        // with the same refusal.
        const account = await accountPorts.accounts.findByNormalizedEmail(normalizedEmail);
        const credential =
          account === undefined
            ? undefined
            : await accountPorts.credentials.findCredential(account.userId);
        if (
          account === undefined ||
          account.emailVerifiedAt === undefined ||
          (credential?.lockedUntil !== undefined &&
            Date.parse(credential.lockedUntil) > now().getTime())
        ) {
          sendError(response, unauthorized());
          return;
        }
        sendJson(response, 200, sessionBody(await issueUserSession(account.userId)));
        return;
      }

      case "POST /v1/auth/password/reset/request": {
        if (accountService === undefined) {
          sendError(response, apiError("unsupported", "accounts are not available on this server"));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseResetRequest(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", "the reset request body is not valid"));
          return;
        }
        const normalizedEmail = normalizeEmail(parsed.email);
        if (
          !resetRequestLimiter.check(`reset.request ${normalizedEmail} ${clientAddressOf(request)}`)
        ) {
          sendError(response, apiError("rate_limited", IDENTITY_RATE_LIMITED_MESSAGE));
          return;
        }
        // The service answers `ok` for an address with no account — no
        // challenge, no mail — and the route answers this same envelope
        // for a real address, so the response cannot disclose which is
        // which.
        await accountService.requestPasswordReset({ email: parsed.email });
        sendJson(response, 200, { requested: true });
        return;
      }

      case "POST /v1/auth/password/reset/complete": {
        if (accountService === undefined || accountPorts === undefined) {
          sendError(response, apiError("unsupported", "accounts are not available on this server"));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseResetComplete(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", "the reset body is not valid"));
          return;
        }
        if (!isAcceptablePassword(parsed.newPassword)) {
          // Strength is the route's to enforce: the service has exactly
          // one failure code, by design. A weak new password is the
          // caller's own error and says nothing about the account.
          sendError(response, apiError("invalid_request", "the new password is not acceptable"));
          return;
        }
        const result = await accountService.resetPassword(parsed);
        if (result.status === "rejected") {
          // Wrong, expired or already-spent code: the same envelope every
          // other credential failure leaves through.
          sendError(response, unauthorized());
          return;
        }
        // A successful reset revokes everything, per the design's
        // invariant: every device session the account holds dies now — a
        // refresh token minted before the reset stops working
        // immediately — and every outstanding OTP is invalidated, so a
        // code mailed before the reset cannot outlive the password it
        // was sent to protect. An address with no account has nothing to
        // revoke, and gets the same envelope.
        const normalizedEmail = normalizeEmail(parsed.email);
        const account = await accountPorts.accounts.findByNormalizedEmail(normalizedEmail);
        if (account !== undefined) {
          await accountPorts.challenges.invalidateAll(normalizedEmail);
          await sessions.revokeAllForUser(account.userId);
        }
        sendJson(response, 200, { reset: true });
        return;
      }

      case "POST /v1/auth/fixture-session": {
        // Fixture/bootstrap seam: this route names the user, the workspace and
        // the claimed role straight from the request body, so anyone can name
        // anyone. It stays because every existing suite uses it as the fixture
        // path, and it must not exist in production — so it answers only when
        // CODEHAVEN_ALLOW_IDENTITY_HEADERS is set, which tests set and
        // production does not. The real path is POST /v1/auth/sign-in with an
        // email and a password, which reads the account and the role from
        // storage and never from the request.
        if (!identityHeadersAllowed()) {
          sendError(response, apiError("unsupported", FIXTURE_SESSION_DISABLED_MESSAGE));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseSignIn(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", "the sign-in body is not valid"));
          return;
        }
        const result = await sessions.signIn({ ...parsed, deviceId: nextId() as DeviceId });
        if (!result.ok) {
          sendError(
            response,
            result.reason === "forbidden"
              ? apiError("forbidden", "the claimed role does not match the membership")
              : apiError("not_found", "the workspace is not available"),
          );
          return;
        }
        sendJson(response, 200, sessionBody(result.issued));
        return;
      }

      case "POST /v1/auth/refresh": {
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const refreshToken = parseRefresh(body.value);
        if (refreshToken === undefined) {
          sendError(response, apiError("invalid_request", "the refresh body is not valid"));
          return;
        }
        const issued = await tokens.refresh(refreshToken);
        if (issued === undefined) {
          // Unknown, expired, revoked and replayed refresh tokens are one case.
          sendError(response, unauthorized());
          return;
        }
        sendJson(response, 200, sessionBody(issued));
        return;
      }

      case "POST /v1/auth/sign-out": {
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        await sessions.signOut(auth.deviceId);
        sendJson(response, 200, { signedOut: true });
        return;
      }

      case "GET /v1/me": {
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        // The workspace list is the caller's own live memberships. A server
        // with no workspace store wired reports an empty list rather than
        // guessing at one.
        const workspaces =
          workspacePorts === undefined
            ? []
            : await workspacePorts.workspaces.listWorkspacesForUser(auth.actor.userId);
        sendJson(response, 200, {
          userId: auth.actor.userId,
          // A user-scoped device carries no workspace: the actor's
          // `workspaceId` is the fail-closed projection and is `undefined`
          // here (see authenticate), which the body reports as `null`.
          workspaceId: auth.actor.workspaceId ?? null,
          workspaces,
        });
        return;
      }

      case "GET /v1/account": {
        if (accountPorts === undefined) {
          sendError(response, apiError("unsupported", "accounts are not available on this server"));
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        // The id comes from the session, never the request: a client-supplied
        // user id would be a client-supplied identity.
        const account = await accountPorts.accounts.findById(auth.actor.userId);
        if (account === undefined) {
          sendError(response, apiError("not_found", NOT_FOUND_MESSAGE));
          return;
        }
        sendJson(response, 200, {
          userId: account.userId,
          email: account.normalizedEmail,
          displayName: account.displayName ?? null,
          emailVerified: account.emailVerifiedAt !== undefined,
        });
        return;
      }

      case "PATCH /v1/account": {
        if (accountPorts === undefined) {
          sendError(response, apiError("unsupported", "accounts are not available on this server"));
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseUpdateAccount(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", "the profile request is not valid"));
          return;
        }
        // `displayName` is the only editable field. The address is the identity
        // and an avatar has no upload path, so neither is accepted here — a
        // body carrying them is refused by `asRecord` before this point.
        const account = await accountPorts.accounts.updateProfile({
          userId: auth.actor.userId,
          displayName: parsed.displayName,
          at: now().toISOString(),
        });
        sendJson(response, 200, {
          userId: account.userId,
          displayName: account.displayName ?? null,
        });
        return;
      }

      case "GET /v1/workspaces": {
        if (workspacePorts === undefined) {
          sendError(
            response,
            apiError("unsupported", "workspaces are not available on this server"),
          );
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        // No `authorize` here, deliberately: the list is the caller's own live
        // memberships, so there is no resource outside the caller's own scope
        // for the action matrix to check — the same shape as the create and
        // accept routes, gated by possession of a session alone.
        const workspaces = await workspacePorts.workspaces.listWorkspacesForUser(auth.actor.userId);
        sendJson(response, 200, { workspaces });
        return;
      }

      case "POST /v1/workspaces": {
        if (workspacePorts === undefined || workspaceAudit === undefined) {
          sendError(
            response,
            apiError("unsupported", "workspaces are not available on this server"),
          );
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        // No `authorize` here, deliberately. The caller has no membership in
        // the workspace being created — creating it is what makes them the
        // owner — so there is nothing for the action matrix to authorize
        // against and every decision would deny. This is the same shape as
        // the invite accept and preview routes, gated by possession of a
        // session alone. Do not "fix" this by adding an authorize call: it can
        // never pass.
        //
        // Device scoping is unchanged by creation: a device names one
        // workspaceId, so the caller's session stays bound to their previous
        // workspace. To act as owner of the new one they sign in to it; this
        // route deliberately does not re-issue tokens for the new workspace.
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const name = parseWorkspaceName(body.value);
        if (name === undefined) {
          sendError(response, apiError("invalid_request", "the workspace name is not valid"));
          return;
        }
        // A fresh uuid cannot collide, so there is no conflict case here.
        const workspaceId = nextId() as WorkspaceId;
        await workspacePorts.workspaces.createWorkspace({
          workspaceId,
          name,
          ownerUserId: auth.actor.userId,
        });
        // The caller's own owner membership, in the same step. This is what
        // closes the bootstrap loop: a membership no longer has to be seeded
        // by hand for the workspace its owner just created.
        await workspacePorts.membershipWrites.addMembership({
          userId: auth.actor.userId,
          workspaceId,
          role: "owner",
        });
        await workspaceAudit.record({
          workspaceId,
          actorUserId: auth.actor.userId,
          action: "workspace.create",
          targetType: "workspace",
          targetId: workspaceId,
          metadata: { name },
        });
        sendJson(response, 201, { workspaceId, name, role: "owner" });
        return;
      }

      case "GET /v1/workspaces/:id/repository": {
        if (workspacePorts === undefined) {
          sendError(
            response,
            apiError("unsupported", "workspaces are not available on this server"),
          );
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        const workspaceId = workspaceIdOf(matched.id);
        if (workspaceId === undefined) {
          sendError(response, apiError("invalid_request", "the workspace id is not valid"));
          return;
        }
        // Which repository a workspace is linked to is not a secret from its
        // members: they are the people whose checkouts have to match it.
        const decision = authorize(auth.actor, "workspace.read", {
          kind: "workspace",
          workspaceId,
        });
        if (!decision.allowed) {
          sendError(response, apiError("forbidden", FORBIDDEN_MESSAGE));
          return;
        }
        const link = await workspacePorts.repositoryLinks.findRepositoryLink(workspaceId);
        sendJson(response, 200, {
          repository: link === undefined ? null : repositoryLinkDto(link),
        });
        return;
      }

      case "POST /v1/workspaces/:id/repository": {
        if (workspacePorts === undefined || workspaceAudit === undefined) {
          sendError(
            response,
            apiError("unsupported", "workspaces are not available on this server"),
          );
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        const workspaceId = workspaceIdOf(matched.id);
        if (workspaceId === undefined) {
          sendError(response, apiError("invalid_request", "the workspace id is not valid"));
          return;
        }
        // Linking a repository changes the workspace record itself, so it is
        // the workspace-update action: owner-only. `authorize` runs before the
        // body is even read, so a non-member learns nothing from the response.
        const decision = authorize(auth.actor, "workspace.update", {
          kind: "workspace",
          workspaceId,
        });
        if (!decision.allowed) {
          sendError(response, apiError("forbidden", FORBIDDEN_MESSAGE));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseRepositoryLink(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", "the repository identity is not valid"));
          return;
        }
        const existing = await workspacePorts.repositoryLinks.findRepositoryLink(workspaceId);
        const changed =
          existing !== undefined &&
          (existing.remoteUrl !== parsed.remoteUrl ||
            existing.defaultBranch !== parsed.defaultBranch);
        if (changed && !parsed.replace) {
          // Never silently overwrite. The person confirmed one identity and is
          // now proposing another, so they have to say so; the current identity
          // is readable from GET .../repository, which is why the envelope
          // carries no details — every conflict of this code stays byte
          // identical, exactly like every other failure here.
          sendError(
            response,
            apiError(
              "conflict",
              "the workspace is linked to a different repository; re-confirm with replace to change it",
            ),
          );
          return;
        }
        const confirmedAt = now().toISOString();
        const saved = await workspacePorts.repositoryLinks.saveRepositoryLink({
          workspaceId,
          remoteUrl: parsed.remoteUrl,
          defaultBranch: parsed.defaultBranch,
          confirmedBy: auth.actor.userId,
          confirmedAt,
          confirmedHead: parsed.headCommit,
        });
        await workspaceAudit.record({
          workspaceId,
          actorUserId: auth.actor.userId,
          action: "repository.link",
          targetType: "repository",
          // Canonical URLs carry no credentials, so the identity itself is the
          // audit story: what was linked, on which branch, and whether it
          // replaced a different repository.
          metadata: {
            remoteUrl: saved.remoteUrl,
            defaultBranch: saved.defaultBranch,
            replaced: changed,
          },
        });
        sendJson(response, 200, { repository: repositoryLinkDto(saved) });
        return;
      }

      case "POST /v1/workspaces/:id/select": {
        if (workspacePorts === undefined) {
          sendError(
            response,
            apiError("unsupported", "workspaces are not available on this server"),
          );
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        const workspaceId = workspaceIdOf(matched.id);
        if (workspaceId === undefined) {
          sendError(response, apiError("invalid_request", "the workspace id is not valid"));
          return;
        }
        // The membership is the authorization. There is no action-matrix entry
        // for "choose a workspace", and a user-scoped session has no workspace
        // for the matrix to compare against — `authorize` would deny every
        // such caller with `cross_workspace`. So the membership check runs
        // first and is the whole gate: a non-member and an unknown workspace
        // are one `forbidden` answer, and only a member of THIS workspace
        // reaches `findWorkspace`, the one place `not_found` can come from.
        const membership = await options.ports.memberships.findMembership(
          auth.actor.userId,
          workspaceId,
        );
        if (membership === undefined || membership.removedAt !== undefined) {
          sendError(response, apiError("forbidden", FORBIDDEN_MESSAGE));
          return;
        }
        const workspace = await workspacePorts.workspaces.findWorkspace(workspaceId);
        if (workspace === undefined) {
          sendError(response, apiError("not_found", NOT_FOUND_MESSAGE));
          return;
        }
        await options.ports.devices.bindDevice(auth.deviceId, {
          workspaceId,
          role: membership.role,
        });
        sendJson(response, 200, { workspaceId, role: membership.role });
        return;
      }

      case "POST /v1/realtime/ticket": {
        // Fail closed. Without a secret there is no signature, and a ticket
        // anyone could forge is worse than no ticket at all: the transport
        // would trust it. So a server that was not given the key says it
        // cannot do this, and mints nothing.
        if (realtimeSecret === undefined) {
          sendError(response, apiError("unsupported", REALTIME_UNSUPPORTED_MESSAGE));
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        // A ticket is workspace-scoped by definition, so a user-scoped
        // session — one issued before a workspace was chosen — has nothing to
        // scope it to and is refused. `authenticate` projects that absence as
        // `undefined` (the domain's actor type cannot express "no workspace
        // yet"), which is exactly the case this refuses.
        const workspaceId: WorkspaceId | undefined = auth.actor.workspaceId;
        if (workspaceId === undefined) {
          sendError(response, apiError("forbidden", FORBIDDEN_MESSAGE));
          return;
        }
        // Membership is re-read at mint time, not trusted from the device
        // row: a ticket must never outlive the membership it was minted
        // against. A removed member who still holds a valid access token gets
        // no ticket here, and one answer covers "never a member" and
        // "removed" alike. The role is read and deliberately not carried —
        // the doc says a ticket has no role authority.
        const membership = await options.ports.memberships.findMembership(
          auth.actor.userId,
          workspaceId,
        );
        if (membership === undefined || membership.removedAt !== undefined) {
          sendError(response, apiError("forbidden", FORBIDDEN_MESSAGE));
          return;
        }
        // No body is read, deliberately: everything a ticket asserts comes
        // from the authenticated device, never from the request. A body sent
        // anyway is ignored rather than parsed.
        const minted = mintRealtimeTicket({
          claims: {
            ticketId: nextId(),
            workspaceId,
            userId: auth.actor.userId,
            deviceId: auth.deviceId,
            // No expiry here: the signer stamps the authoritative one from
            // this same clock, and its input type omits the field so a route
            // cannot ask for a longer-lived ticket.
          },
          secret: realtimeSecret,
          now,
        });
        sendJson(response, 200, { ticket: minted.ticket, expiresAt: minted.expiresAt });
        return;
      }

      case "GET /v1/workspaces/:id/members": {
        if (workspacePorts === undefined) {
          sendError(
            response,
            apiError("unsupported", "workspaces are not available on this server"),
          );
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        const workspaceId = workspaceIdOf(matched.id);
        if (workspaceId === undefined) {
          sendError(response, apiError("invalid_request", "the workspace id is not valid"));
          return;
        }
        // Any member may see the roster; only an owner may change it. Reading it
        // is `workspace.read`, which every role carries.
        const decision = authorize(auth.actor, "workspace.read", {
          kind: "workspace",
          workspaceId,
        });
        if (!decision.allowed) {
          sendError(response, apiError("forbidden", FORBIDDEN_MESSAGE));
          return;
        }
        const workspace = await workspacePorts.workspaces.findWorkspace(workspaceId);
        if (workspace === undefined) {
          sendError(response, apiError("not_found", NOT_FOUND_MESSAGE));
          return;
        }
        const memberships = await options.ports.memberships.listMemberships(workspaceId);
        // The account store is optional: without it the roster still lists ids
        // and roles, and the names are simply unknown rather than invented.
        const accounts = accountPorts?.accounts;
        // A member's email is disclosed only to the role that administers the
        // roster — `owner`, the same role that alone may change membership. Any
        // role carries `workspace.read`, so without this a `viewer` could harvest
        // every other member's address from a roster read. The id, role and
        // display name stay visible to all members; only the address narrows.
        const emailsAreDisclosed = auth.actor.role === "owner";
        const members = await Promise.all(
          memberships.map(async (membership) => {
            const account =
              accounts === undefined ? undefined : await accounts.findById(membership.userId);
            return {
              userId: membership.userId,
              role: membership.role,
              displayName: account?.displayName ?? null,
              email: emailsAreDisclosed ? (account?.normalizedEmail ?? null) : null,
              joinedAt: membership.createdAt ?? null,
            };
          }),
        );
        sendJson(response, 200, { workspaceId, members });
        return;
      }

      case "POST /v1/workspaces/:id/members/:userId/role": {
        if (workspacePorts === undefined || workspaceAudit === undefined) {
          sendError(
            response,
            apiError("unsupported", "workspaces are not available on this server"),
          );
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        const workspaceId = workspaceIdOf(matched.id);
        const targetUserId = participantIdOf(matched);
        if (workspaceId === undefined || targetUserId === undefined) {
          sendError(response, apiError("invalid_request", "the member request is not valid"));
          return;
        }
        // Owner-only, and checked before the target is read: a non-owner learns
        // nothing about who exists in a workspace they cannot administer.
        const decision = authorize(auth.actor, "member.role.update", {
          kind: "workspace",
          workspaceId,
        });
        if (!decision.allowed) {
          sendError(response, apiError("forbidden", FORBIDDEN_MESSAGE));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseRoleChange(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", "the role request is not valid"));
          return;
        }
        const workspace = await workspacePorts.workspaces.findWorkspace(workspaceId);
        if (workspace === undefined) {
          sendError(response, apiError("not_found", NOT_FOUND_MESSAGE));
          return;
        }
        const target = await options.ports.memberships.findMembership(targetUserId, workspaceId);
        if (target === undefined || target.removedAt !== undefined) {
          sendError(response, apiError("not_found", NOT_FOUND_MESSAGE));
          return;
        }
        // Ownership is created with the workspace and is not transferable here;
        // demoting the only owner would leave nobody who can administer it.
        if (target.role === "owner") {
          sendError(response, apiError("conflict", "the owner's role cannot be changed"));
          return;
        }
        await workspacePorts.membershipWrites.updateRole(targetUserId, workspaceId, parsed.role);
        // `authenticate` reads the role from the device row, so the snapshot has
        // to move with the membership or the new role would not take effect
        // until the member signed in again.
        await options.ports.devices.updateRoleForUser(targetUserId, workspaceId, parsed.role);
        await workspaceAudit.record({
          workspaceId,
          actorUserId: auth.actor.userId,
          action: "member.role.update",
          targetType: "member",
          targetId: targetUserId,
          metadata: { from: target.role, to: parsed.role },
        });
        sendJson(response, 200, { workspaceId, userId: targetUserId, role: parsed.role });
        return;
      }

      case "POST /v1/workspaces/:id/members": {
        if (workspacePorts === undefined || workspaceAudit === undefined) {
          sendError(
            response,
            apiError("unsupported", "workspaces are not available on this server"),
          );
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        const workspaceId = workspaceIdOf(matched.id);
        if (workspaceId === undefined) {
          sendError(response, apiError("invalid_request", "the workspace id is not valid"));
          return;
        }
        // `authorize` runs before existence is ever consulted. A non-member —
        // an actor whose session is scoped to a different workspace — is denied
        // here with `forbidden`, so an unknown workspace and one the caller
        // does not belong to leave through the same door and neither reveals
        // whether the workspace exists. Only an owner of THIS workspace passes,
        // and only then is `findWorkspace` reached.
        const decision = authorize(auth.actor, "member.role.update", {
          kind: "workspace",
          workspaceId,
        });
        if (!decision.allowed) {
          sendError(response, apiError("forbidden", FORBIDDEN_MESSAGE));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseAddMember(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", "the member request is not valid"));
          return;
        }
        const workspace = await workspacePorts.workspaces.findWorkspace(workspaceId);
        if (workspace === undefined) {
          sendError(response, apiError("not_found", NOT_FOUND_MESSAGE));
          return;
        }
        const existing = await options.ports.memberships.findMembership(parsed.userId, workspaceId);
        if (existing !== undefined && existing.removedAt === undefined) {
          // `unique (workspace_id, user_id)`: a live member cannot be added a
          // second time.
          sendError(
            response,
            apiError("conflict", "the user is already a member of this workspace"),
          );
          return;
        }
        // No row, or a removed row: both write one fresh row. A removed
        // membership is therefore a reactivation — `addMembership` clears
        // `removed_at` on the single row the unique constraint already owns,
        // rather than inserting a second one.
        await workspacePorts.membershipWrites.addMembership({
          userId: parsed.userId,
          workspaceId,
          role: parsed.role,
        });
        await workspaceAudit.record({
          workspaceId,
          actorUserId: auth.actor.userId,
          action: "member.add",
          targetType: "member",
          targetId: parsed.userId,
          metadata: { role: parsed.role },
        });
        sendJson(response, 201, { workspaceId, userId: parsed.userId, role: parsed.role });
        return;
      }

      case "POST /v1/workspaces/:id/sessions": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseCreateSessionBody(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", SESSION_INVALID_MESSAGE));
          return;
        }
        // No authorization here: the service resolves the caller's live
        // membership and decides. Re-checking in the route would be a second
        // copy of the rule, and the copy that drifts is always the one in the
        // hot path.
        const result = await caller.services.createSession({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          ...parsed,
        });
        if (!result.ok) {
          sendError(response, sessionError(result.reason));
          return;
        }
        sendJson(response, 201, sessionViewDto(result.value));
        return;
      }

      case "GET /v1/workspaces/:id/sessions": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const result = await caller.services.listSessions({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
        });
        if (!result.ok) {
          sendError(response, sessionError(result.reason));
          return;
        }
        sendJson(response, 200, { sessions: result.value.map(sessionDto) });
        return;
      }

      case "GET /v1/workspaces/:id/sessions/:sessionId": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = sessionIdOf(matched);
        if (sessionId === undefined) {
          sendError(response, apiError("invalid_request", "the session id is not valid"));
          return;
        }
        const result = await caller.services.readSession({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId,
        });
        if (!result.ok) {
          sendError(response, sessionError(result.reason));
          return;
        }
        sendJson(response, 200, sessionViewDto(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/end": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = sessionIdOf(matched);
        if (sessionId === undefined) {
          sendError(response, apiError("invalid_request", "the session id is not valid"));
          return;
        }
        // Idempotent at the service: a retried end answers 200, not 409.
        const result = await caller.services.endSession({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId,
        });
        if (!result.ok) {
          sendError(response, sessionError(result.reason));
          return;
        }
        sendJson(response, 200, sessionViewDto(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/participants": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = sessionIdOf(matched);
        if (sessionId === undefined) {
          sendError(response, apiError("invalid_request", "the session id is not valid"));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const targetUserId = parseParticipantBody(body.value);
        if (targetUserId === undefined) {
          sendError(response, apiError("invalid_request", SESSION_INVALID_MESSAGE));
          return;
        }
        const result = await caller.services.addParticipant({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId,
          targetUserId,
        });
        if (!result.ok) {
          sendError(response, sessionError(result.reason));
          return;
        }
        sendJson(response, 201, sessionViewDto(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/participants/:userId/remove": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = sessionIdOf(matched);
        const targetUserId = participantIdOf(matched);
        if (sessionId === undefined || targetUserId === undefined) {
          sendError(response, apiError("invalid_request", "the participant id is not valid"));
          return;
        }
        const result = await caller.services.removeParticipant({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId,
          targetUserId,
        });
        if (!result.ok) {
          sendError(response, sessionError(result.reason));
          return;
        }
        sendJson(response, 200, sessionViewDto(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/events": {
        const caller = await laneEventCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", LANE_EVENT_INVALID_MESSAGE));
          return;
        }
        const result = await caller.service.append({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId: caller.sessionId,
          laneId: caller.laneId,
          event: body.value,
        });
        if (!result.ok) {
          sendError(
            response,
            laneEventError(result.reason, "conflict" in result ? result.conflict : undefined),
          );
          return;
        }
        // `201` for both a first store and an idempotent retry: the body is the
        // stored row either way, and its `laneSequence` is what tells a client
        // whether its delivery was the one that allocated the cursor.
        sendJson(response, 201, laneEventDto(result.value));
        return;
      }

      case "GET /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/events": {
        const caller = await laneEventCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const query = queryOf(request);
        const after = parseCursor(query.get("after"), 0);
        const limit = parseCursor(query.get("limit"), LANE_EVENT_PAGE_LIMIT);
        if (after === undefined || limit === undefined) {
          sendError(response, apiError("invalid_request", LANE_EVENT_INVALID_MESSAGE));
          return;
        }
        const result = await caller.service.read({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId: caller.sessionId,
          laneId: caller.laneId,
          after,
          limit,
        });
        if (!result.ok) {
          sendError(
            response,
            laneEventError(result.reason, "conflict" in result ? result.conflict : undefined),
          );
          return;
        }
        sendJson(response, 200, {
          events: result.value.events.map(laneEventDto),
          nextCursor: result.value.nextCursor,
          latest: result.value.latest,
          caughtUp: result.value.caughtUp,
        });
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots": {
        const caller = await snapshotCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", SNAPSHOT_INVALID_MESSAGE));
          return;
        }
        const result = await caller.service.publish({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          deviceId: caller.deviceId,
          sessionId: caller.sessionId,
          laneId: caller.laneId,
          snapshot: body.value,
        });
        if (!result.ok) {
          sendError(
            response,
            snapshotError(result.reason, "conflict" in result ? result.conflict : undefined),
          );
          return;
        }
        // `201` for a first store and for an idempotent retry: the body is the
        // stored row either way, exactly as the lane-event append does.
        sendJson(response, 201, snapshotResultSchema.parse({ snapshot: result.value }));
        return;
      }

      case "GET /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots": {
        const caller = await snapshotCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const limit = parseCursor(queryOf(request).get("limit"), 50);
        if (limit === undefined) {
          sendError(response, apiError("invalid_request", SNAPSHOT_INVALID_MESSAGE));
          return;
        }
        const result = await caller.service.list({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId: caller.sessionId,
          laneId: caller.laneId,
          limit,
        });
        if (!result.ok) {
          // `list` cannot answer a conflict, so there is no reason to carry one.
          sendError(response, snapshotError(result.reason));
          return;
        }
        // The service owns the clamp (`SNAPSHOT_PAGE_LIMIT`), and its test
        // proves it with 101 stored rows; a second slice here would be a
        // second implementation that can silently differ.
        sendJson(response, 200, snapshotListResultSchema.parse({ snapshots: result.value }));
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots/:snapshotId/review": {
        const caller = await snapshotCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const snapshotId = snapshotIdOf(matched);
        if (snapshotId === undefined) {
          sendError(response, apiError("invalid_request", SNAPSHOT_INVALID_MESSAGE));
          return;
        }
        const result = await caller.service.review({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId: caller.sessionId,
          laneId: caller.laneId,
          snapshotId,
        });
        if (!result.ok) {
          sendError(
            response,
            snapshotError(result.reason, "conflict" in result ? result.conflict : undefined),
          );
          return;
        }
        sendJson(response, 200, snapshotResultSchema.parse({ snapshot: result.value }));
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots/:snapshotId/apply": {
        const caller = await snapshotCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const snapshotId = snapshotIdOf(matched);
        if (snapshotId === undefined) {
          sendError(response, apiError("invalid_request", SNAPSHOT_INVALID_MESSAGE));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", SNAPSHOT_INVALID_MESSAGE));
          return;
        }
        const result = await caller.service.recordApply({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId: caller.sessionId,
          sourceLaneId: caller.laneId,
          snapshotId,
          body: body.value,
        });
        if (!result.ok) {
          sendError(
            response,
            snapshotError(result.reason, "conflict" in result ? result.conflict : undefined),
          );
          return;
        }
        sendJson(response, 200, snapshotResultSchema.parse({ snapshot: result.value }));
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots/:snapshotId/resolve": {
        const caller = await snapshotCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const snapshotId = snapshotIdOf(matched);
        if (snapshotId === undefined) {
          sendError(response, apiError("invalid_request", SNAPSHOT_INVALID_MESSAGE));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", SNAPSHOT_INVALID_MESSAGE));
          return;
        }
        const result = await caller.service.resolve({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId: caller.sessionId,
          sourceLaneId: caller.laneId,
          snapshotId,
          body: body.value,
        });
        if (!result.ok) {
          sendError(
            response,
            snapshotError(result.reason, "conflict" in result ? result.conflict : undefined),
          );
          return;
        }
        sendJson(response, 200, snapshotResultSchema.parse({ snapshot: result.value }));
        return;
      }

      case "GET /v1/workspaces/:id/sessions/:sessionId/lanes": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = sessionIdOf(matched);
        if (sessionId === undefined) {
          sendError(response, apiError("invalid_request", "the session id is not valid"));
          return;
        }
        const result = await caller.services.readLanes({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId,
        });
        if (!result.ok) {
          sendError(response, sessionError(result.reason));
          return;
        }
        sendJson(response, 200, { lanes: result.value.map(laneDto) });
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/lanes": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = sessionIdOf(matched);
        if (sessionId === undefined) {
          sendError(response, apiError("invalid_request", "the session id is not valid"));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseJoinLaneBody(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", SESSION_INVALID_MESSAGE));
          return;
        }
        const result = await caller.services.joinLane({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId,
          ...parsed,
        });
        if (!result.ok) {
          sendError(response, sessionError(result.reason));
          return;
        }
        sendJson(response, 201, laneDto(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/worktree": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = sessionIdOf(matched);
        const laneId = laneIdOf(matched);
        if (sessionId === undefined || laneId === undefined) {
          sendError(response, apiError("invalid_request", "the lane id is not valid"));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const metadata = parseLaneWorktreeBody(body.value);
        if (metadata === undefined) {
          sendError(response, apiError("invalid_request", SESSION_INVALID_MESSAGE));
          return;
        }
        const result = await caller.services.attachLaneWorktree({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId,
          laneId,
          metadata,
        });
        if (!result.ok) {
          sendError(response, sessionError(result.reason));
          return;
        }
        sendJson(response, 200, laneDto(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/leave": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = sessionIdOf(matched);
        const laneId = laneIdOf(matched);
        if (sessionId === undefined || laneId === undefined) {
          sendError(response, apiError("invalid_request", "the lane id is not valid"));
          return;
        }
        const result = await caller.services.leaveLane({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId,
          laneId,
        });
        if (!result.ok) {
          sendError(response, sessionError(result.reason));
          return;
        }
        sendJson(response, 200, laneDto(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/status": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = sessionIdOf(matched);
        const laneId = laneIdOf(matched);
        if (sessionId === undefined || laneId === undefined) {
          sendError(response, apiError("invalid_request", "the lane id is not valid"));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const status = parseAgentStatusBody(body.value);
        if (status === undefined) {
          sendError(response, apiError("invalid_request", SESSION_INVALID_MESSAGE));
          return;
        }
        const result = await caller.services.setAgentStatus({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId,
          laneId,
          status,
        });
        if (!result.ok) {
          sendError(response, sessionError(result.reason));
          return;
        }
        sendJson(response, 200, laneDto(result.value));
        return;
      }

      case "GET /v1/workspaces/:id/sessions/:sessionId/plan": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = sessionIdOf(matched);
        if (sessionId === undefined) {
          sendError(response, apiError("invalid_request", "the session id is not valid"));
          return;
        }
        const result = await caller.plan.readPlan({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId,
        });
        if (!result.ok) {
          sendError(response, planError(result.reason));
          return;
        }
        sendJson(response, 200, planViewDto(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/plan/steps": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = sessionIdOf(matched);
        if (sessionId === undefined) {
          sendError(response, apiError("invalid_request", "the session id is not valid"));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseCreateStepBody(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", PLAN_INVALID_MESSAGE));
          return;
        }
        const result = await caller.plan.createStep({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId,
          ...parsed,
        });
        if (!result.ok) {
          sendError(response, planError(result.reason));
          return;
        }
        sendJson(response, 201, planStepDto(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/plan/steps/:stepId/update": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = sessionIdOf(matched);
        const stepId = stepIdOf(matched);
        if (sessionId === undefined || stepId === undefined) {
          sendError(response, apiError("invalid_request", "the plan step id is not valid"));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseUpdateStepBody(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", PLAN_INVALID_MESSAGE));
          return;
        }
        const result = await caller.plan.updateStep({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId,
          stepId,
          ...parsed,
        });
        if (!result.ok) {
          // The current row rides along on a version conflict, so the caller can
          // reconcile without a second round trip.
          sendError(response, planError(result.reason, result.current));
          return;
        }
        sendJson(response, 200, planStepDto(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/plan/dependencies": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = sessionIdOf(matched);
        if (sessionId === undefined) {
          sendError(response, apiError("invalid_request", "the session id is not valid"));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseDependencyBody(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", PLAN_INVALID_MESSAGE));
          return;
        }
        const result = await caller.plan.addDependency({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId,
          ...parsed,
        });
        if (!result.ok) {
          sendError(response, planError(result.reason));
          return;
        }
        sendJson(response, 201, dependencyDto(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/plan/dependencies/remove": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = sessionIdOf(matched);
        if (sessionId === undefined) {
          sendError(response, apiError("invalid_request", "the session id is not valid"));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseDependencyBody(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", PLAN_INVALID_MESSAGE));
          return;
        }
        const result = await caller.plan.removeDependency({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId,
          ...parsed,
        });
        if (!result.ok) {
          sendError(response, planError(result.reason));
          return;
        }
        sendJson(response, 200, planViewDto(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/comments": {
        const caller = await commentCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseCreateCommentBody(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", COMMENT_INVALID_MESSAGE));
          return;
        }
        const result = await caller.service.createComment({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId: caller.sessionId,
          ...parsed,
        });
        if (!result.ok) {
          sendError(response, commentError(result.reason));
          return;
        }
        sendJson(response, 201, commentDto(result.value));
        return;
      }

      case "GET /v1/workspaces/:id/sessions/:sessionId/comments": {
        const caller = await commentCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const query = queryOf(request);
        const stepId = query.get("stepId");
        const result = await caller.service.listComments({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId: caller.sessionId,
          // An empty or absent parameter means "no filter", not "a step whose id
          // is the empty string". The service validates the id it is given.
          ...(stepId === null || stepId === "" ? {} : { stepId: stepId as PlanStepId }),
          includeResolved: query.get("includeResolved") === "true",
        });
        if (!result.ok) {
          sendError(response, commentError(result.reason));
          return;
        }
        sendJson(response, 200, { comments: result.value.map(commentDto) });
        return;
      }

      case "POST /v1/workspaces/:id/sessions/:sessionId/comments/:commentId/resolve": {
        const caller = await commentCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const commentId = commentIdOf(matched);
        if (commentId === undefined) {
          sendError(response, apiError("invalid_request", COMMENT_INVALID_MESSAGE));
          return;
        }
        const result = await caller.service.resolveComment({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          sessionId: caller.sessionId,
          commentId,
        });
        if (!result.ok) {
          sendError(response, commentError(result.reason));
          return;
        }
        sendJson(response, 200, commentDto(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/presence": {
        const caller = await presenceCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parsePresenceBody(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", PRESENCE_INVALID_MESSAGE));
          return;
        }
        const result = await caller.service.publish({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          ...parsed,
        });
        if (!result.ok) {
          sendError(response, presenceError(result.reason));
          return;
        }
        // `200`, not `201`: a heartbeat is not a creation. The same row is
        // updated every time, and a client that retried a beat would get a
        // different status code for the same outcome.
        sendJson(response, 200, presenceDto(result.value));
        return;
      }

      case "GET /v1/workspaces/:id/presence": {
        const caller = await presenceCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = queryOf(request).get("sessionId");
        const result = await caller.service.list({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          ...(sessionId === null || sessionId === "" ? {} : { sessionId: sessionId as SessionId }),
        });
        if (!result.ok) {
          sendError(response, presenceError(result.reason));
          return;
        }
        sendJson(response, 200, { presence: result.value.map(presenceDto) });
        return;
      }

      case "GET /v1/workspaces/:id/notifications": {
        const caller = await notificationCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        // The drain is the delivery, and it is best-effort by design: the
        // person asked for their list, and a failed delivery is already
        // recorded on the queue row as `last_error_code` — which is more
        // durable than a 500. `drain` swallows per-row failures itself, but
        // `claimPending` and `listOwners` can still throw, and a queue problem
        // must not cost the caller the list they asked for.
        try {
          await caller.service.drain({ workspaceId: caller.workspaceId, limit: DRAIN_LIMIT });
        } catch {
          // Deliberately not surfaced. The row's `last_error_code` is where a
          // failure is diagnosed; this response is not a log.
        }
        const result = await caller.service.list({
          recipientId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          limit: NOTIFICATION_PAGE_LIMIT,
        });
        sendJson(
          response,
          200,
          notificationListResultSchema.parse({ notifications: result.map(notificationDto) }),
        );
        return;
      }

      case "POST /v1/workspaces/:id/notifications/:notificationId/read": {
        const caller = await notificationCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const notificationId = notificationIdOf(matched.params?.notificationId);
        if (notificationId === undefined) {
          sendError(response, apiError("invalid_request", "the notification id is not valid"));
          return;
        }
        const result = await caller.service.markRead({
          workspaceId: caller.workspaceId,
          recipientId: caller.actorUserId,
          notificationId,
        });
        if (!result.ok) {
          // Absent, another person's, and another workspace's are one answer:
          // a caller must not be able to tell a row that is not theirs from a
          // row that does not exist, because the difference is information
          // about somebody else's list.
          sendError(response, apiError("not_found", NOT_FOUND_MESSAGE));
          return;
        }
        // `{ kind }` and nothing else. The subject id would name a record the
        // caller may already know, and the statement would put a memory's
        // content into a table whose retention nobody chose for it.
        await caller.audit.record({
          workspaceId: caller.workspaceId,
          actorUserId: caller.actorUserId,
          action: "notification.read",
          targetType: "notification",
          metadata: { kind: result.value.kind },
        });
        sendJson(
          response,
          200,
          notificationReadResultSchema.parse({ notification: notificationDto(result.value) }),
        );
        return;
      }

      case "POST /v1/workspaces/:id/messages": {
        const caller = await messageCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", MESSAGE_INVALID_MESSAGE));
          return;
        }
        // The payload travels unparsed. The service is where the contract is
        // validated, so the route holds no rule of its own — and a rejected
        // value leaves through the one fixed sentence, never echoed.
        const result = await caller.service.send({
          caller: caller.caller,
          workspaceId: caller.workspaceId,
          payload: body.value,
        });
        if (!result.ok) {
          sendError(response, messageError(result.reason));
          return;
        }
        // `201` on the dedupe path too: what the caller asked for exists, and
        // a retry that saw `409` would be pushed into a second code path for
        // the outcome the key exists to make identical.
        sendJson(response, 201, messageSendResultSchema.parse(result.value));
        return;
      }

      case "GET /v1/workspaces/:id/messages": {
        const caller = await messageCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const query = queryOf(request);
        const sessionId = query.get("sessionId");
        const laneId = query.get("laneId");
        const limit = query.get("limit");
        // The names the query may carry, and only these; the service's
        // strict schema is what refuses an unknown one, and an unparseable
        // `limit` reaches it as `NaN` and is refused the same way.
        const result = await caller.service.list({
          caller: caller.caller,
          workspaceId: caller.workspaceId,
          query: {
            ...(sessionId === null || sessionId === "" ? {} : { sessionId }),
            ...(laneId === null || laneId === "" ? {} : { laneId }),
            ...(limit === null || limit === "" ? {} : { limit: Number(limit) }),
          },
        });
        if (!result.ok) {
          sendError(response, messageError(result.reason));
          return;
        }
        sendJson(response, 200, messageListResultSchema.parse(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/messages/receipt": {
        const caller = await messageCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", MESSAGE_INVALID_MESSAGE));
          return;
        }
        const result = await caller.service.receipt({
          caller: caller.caller,
          workspaceId: caller.workspaceId,
          payload: body.value,
        });
        if (!result.ok) {
          sendError(response, messageError(result.reason));
          return;
        }
        sendJson(response, 200, messageReceiptResultSchema.parse(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/lanes/:laneId/capability": {
        if (messageServices === undefined) {
          sendError(response, apiError("unsupported", MESSAGES_UNSUPPORTED_MESSAGE));
          return;
        }
        // A person only. The header the message routes read is deliberately
        // not consulted here: a lane that could mint a capability could mint
        // one for ANOTHER lane, which is the escalation the capability exists
        // to prevent.
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        const workspaceId = workspaceIdOf(matched.id);
        const laneId = laneIdOf(matched);
        if (workspaceId === undefined || laneId === undefined) {
          sendError(response, apiError("invalid_request", "the lane id is not valid"));
          return;
        }
        const result = await messageServices.mintCapability({
          actorUserId: auth.actor.userId,
          workspaceId,
          laneId,
        });
        if (!result.ok) {
          sendError(response, messageError(result.reason));
          return;
        }
        sendJson(response, 201, laneCapabilityResultSchema.parse(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/memory": {
        const caller = await memoryCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseMemoryContentBody(body.value, { withSupersedes: false });
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", MEMORY_INVALID_MESSAGE));
          return;
        }
        const { supersedesMemoryId: _ignored, ...content } = parsed;
        const result = await caller.service.propose({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          ...content,
        });
        if (!result.ok) {
          sendError(response, memoryFailure(result));
          return;
        }
        sendJson(response, 201, memoryDto(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/memory/agent-start": {
        const caller = await memoryCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseAgentStartBody(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", MEMORY_INVALID_MESSAGE));
          return;
        }
        const result = await caller.service.agentStart({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          ...parsed,
        });
        if (!result.ok) {
          sendError(response, memoryFailure(result));
          return;
        }
        // `200`, not `201`: nothing was created. The package is a rendering of
        // the store at this instant, and asking twice returns the same thing.
        sendJson(response, 200, {
          promptVersion: result.value.promptVersion,
          renderedInstructions: result.value.renderedInstructions,
          approvedMemory: result.value.approvedMemory,
          contextManifest: result.value.contextManifest,
          promptHash: result.value.promptHash,
          excluded: result.value.excluded,
        });
        return;
      }

      case "POST /v1/workspaces/:id/memory/:memoryId/decision": {
        const caller = await memoryCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const memoryId = memoryIdOf(matched.params?.memoryId);
        if (memoryId === undefined) {
          sendError(response, apiError("invalid_request", MEMORY_INVALID_MESSAGE));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseMemoryDecisionBody(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", MEMORY_INVALID_MESSAGE));
          return;
        }
        const result = await caller.service.settle({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          memoryId,
          ...parsed,
        });
        if (!result.ok) {
          sendError(response, memoryFailure(result));
          return;
        }
        sendJson(response, 200, memoryDto(result.value));
        return;
      }

      case "POST /v1/workspaces/:id/memory/:memoryId/refresh": {
        const caller = await memoryCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const memoryId = memoryIdOf(matched.params?.memoryId);
        if (memoryId === undefined) {
          sendError(response, apiError("invalid_request", MEMORY_INVALID_MESSAGE));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseMemoryContentBody(body.value, { withSupersedes: true });
        const supersedesMemoryId = parsed?.supersedesMemoryId;
        if (parsed === undefined || supersedesMemoryId === undefined) {
          sendError(response, apiError("invalid_request", MEMORY_INVALID_MESSAGE));
          return;
        }
        // The path names the new memory; the body names the one it replaces. A
        // refresh that named itself would supersede nothing.
        if (parsed.memoryId !== memoryId) {
          sendError(response, apiError("invalid_request", MEMORY_INVALID_MESSAGE));
          return;
        }
        const result = await caller.service.refresh({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          ...parsed,
          supersedesMemoryId,
        });
        if (!result.ok) {
          sendError(response, memoryFailure(result));
          return;
        }
        sendJson(response, 201, memoryDto(result.value));
        return;
      }

      case "GET /v1/workspaces/:id/memory": {
        const caller = await memoryCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const sessionId = queryOf(request).get("sessionId");
        const result = await caller.service.list({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          ...(sessionId === null || sessionId === "" ? {} : { sessionId: sessionId as SessionId }),
        });
        if (!result.ok) {
          sendError(response, memoryFailure(result));
          return;
        }
        sendJson(response, 200, { memories: result.value.map(memoryDto) });
        return;
      }

      case "GET /v1/workspaces/:id/activity": {
        const caller = await sessionCaller(request, matched);
        if (!caller.ok) {
          sendError(response, caller.response);
          return;
        }
        const query = queryOf(request);
        const after = parseCursor(query.get("after"), 0);
        const limit = parseCursor(query.get("limit"), DEFAULT_ACTIVITY_LIMIT);
        if (after === undefined || limit === undefined) {
          sendError(response, apiError("invalid_request", ACTIVITY_INVALID_MESSAGE));
          return;
        }
        const result = await caller.activity.read({
          actorUserId: caller.actorUserId,
          workspaceId: caller.workspaceId,
          after,
          limit,
        });
        if (!result.ok) {
          sendError(response, activityError(result.reason, result.expected));
          return;
        }
        // `caughtUp` is computed server-side because "am I done" is asked every
        // poll, and subtracting two numbers by hand is answered wrong eventually.
        sendJson(response, 200, {
          events: result.value.events.map(activityEventDto),
          nextCursor: result.value.nextCursor,
          latest: result.value.latest,
          caughtUp: result.value.caughtUp,
        });
        return;
      }

      case "GET /v1/workspaces/:id/events": {
        // The one route that authenticates with a ticket instead of a bearer
        // token. The ticket travels in the `Authorization` header for a client
        // that can set one, because a credential in a URL is a credential in a
        // log; the query string stays for `EventSource`, which cannot set a
        // header. Either way it is a short-lived signed ticket rather than the
        // access token itself.
        if (realtimeSecret === undefined || realtimeStream === undefined) {
          sendError(response, apiError("unsupported", REALTIME_UNSUPPORTED_MESSAGE));
          return;
        }
        const workspaceId = workspaceIdOf(matched.id);
        if (workspaceId === undefined) {
          sendError(response, apiError("invalid_request", "the workspace id is not valid"));
          return;
        }
        const query = queryOf(request);
        const authorization = request.headers.authorization;
        const headerTicket =
          typeof authorization === "string" && authorization.startsWith("Bearer ")
            ? authorization.slice("Bearer ".length)
            : undefined;
        // The header wins, and a bad header is a 401 rather than a fall back to
        // the query: a client that sent one credential must not be served under
        // another it happened to leave in the URL.
        const ticket = headerTicket ?? query.get("ticket");
        if (ticket === null || ticket.length === 0) {
          sendError(response, unauthorized());
          return;
        }
        const verified = verifyRealtimeTicket({ ticket, secret: realtimeSecret, now });
        if (verified.status !== "valid") {
          sendError(response, unauthorized());
          return;
        }
        // The ticket names its workspace; the path names one. A mismatch is a
        // client sending one workspace's credential to another's channel.
        if (verified.claims.workspaceId !== workspaceId) {
          sendError(response, apiError("forbidden", FORBIDDEN_MESSAGE));
          return;
        }
        // Membership is read again here even though the mint read it. The ticket
        // is two minutes old at most, but it is a bearer credential and the
        // stream is the thing that actually sends data; the check that decides
        // whether data flows belongs at the point data flows.
        const membership = await options.ports.memberships.findMembership(
          verified.claims.userId,
          workspaceId,
        );
        if (membership === undefined || membership.removedAt !== undefined) {
          sendError(response, apiError("forbidden", FORBIDDEN_MESSAGE));
          return;
        }
        // A reconnecting `EventSource` sends `Last-Event-ID` and nothing else, so
        // that header outranks the query parameter: it is the client's actual
        // position, and honouring the stale parameter instead would replay.
        const lastEventId = request.headers["last-event-id"];
        const resumeFrom =
          typeof lastEventId === "string" && lastEventId.length > 0
            ? lastEventId
            : query.get("after");
        const after = parseCursor(resumeFrom, 0);
        if (after === undefined) {
          sendError(response, apiError("invalid_request", ACTIVITY_INVALID_MESSAGE));
          return;
        }
        try {
          // Takes ownership of the response: this case never writes to it again.
          realtimeStream.attach({
            request,
            response,
            workspaceId,
            userId: verified.claims.userId,
            after,
          });
        } catch {
          // Headers may already be sent, so there is no envelope left to write.
          if (!response.writableEnded) {
            response.end();
          }
        }
        return;
      }

      case "POST /v1/invitations": {
        if (invitationPorts === undefined || invitationServices === undefined) {
          sendError(
            response,
            apiError("unsupported", "invitations are not available on this server"),
          );
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        // Per actor and per action, so a spammer cannot borrow another
        // actor's budget and an owner's accepts cannot spend their mints.
        if (!createLimiter.check(`invite.create ${auth.actor.userId}`)) {
          sendError(response, apiError("rate_limited", "too many invitations; try again later"));
          return;
        }
        // The first route to consult the action matrix: only an owner mints,
        // and a removed member is denied by `authorize` itself.
        const decision = authorize(auth.actor, "invite.create", {
          kind: "invite",
          workspaceId: auth.actor.workspaceId,
        });
        if (!decision.allowed) {
          sendError(response, apiError("forbidden", FORBIDDEN_MESSAGE));
          return;
        }
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const parsed = parseCreateInvitation(body.value);
        if (parsed === undefined) {
          sendError(response, apiError("invalid_request", "the invitation request is not valid"));
          return;
        }
        const result = await invitationServices.invitations.create({
          workspaceId: auth.actor.workspaceId,
          createdBy: auth.actor.userId,
          role: parsed.role,
          expiresAt: parsed.expiresAt,
          maxUses: parsed.maxUses,
        });
        if (!result.ok) {
          // A past or unparseable expiry and a non-positive use count are one
          // answer: the request is not a mintable invitation.
          sendError(response, apiError("invalid_request", "the invitation request is not valid"));
          return;
        }
        await invitationServices.audit.record({
          workspaceId: auth.actor.workspaceId,
          actorUserId: auth.actor.userId,
          action: "invite.create",
          targetType: "invitation",
          targetId: result.invitation.invitationId,
          metadata: { role: result.invitation.role },
        });
        sendJson(response, 201, createdBody(result.invitation));
        return;
      }

      case "GET /v1/invitations": {
        if (invitationPorts === undefined || invitationServices === undefined) {
          sendError(
            response,
            apiError("unsupported", "invitations are not available on this server"),
          );
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        const decision = authorize(auth.actor, "member.read", {
          kind: "member",
          workspaceId: auth.actor.workspaceId,
        });
        if (!decision.allowed) {
          sendError(response, apiError("forbidden", FORBIDDEN_MESSAGE));
          return;
        }
        const owned = await invitationPorts.invitations.listInvitations(auth.actor.workspaceId);
        sendJson(response, 200, { invitations: owned.map(invitationSummary) });
        return;
      }

      case "POST /v1/invitations/:id/revoke": {
        if (invitationPorts === undefined || invitationServices === undefined) {
          sendError(
            response,
            apiError("unsupported", "invitations are not available on this server"),
          );
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        const decision = authorize(auth.actor, "invite.revoke", {
          kind: "invite",
          workspaceId: auth.actor.workspaceId,
        });
        if (!decision.allowed) {
          sendError(response, apiError("forbidden", FORBIDDEN_MESSAGE));
          return;
        }
        const invitationId = invitationIdOf(matched.id);
        if (invitationId === undefined) {
          sendError(response, apiError("invalid_request", "the invitation id is not valid"));
          return;
        }
        const revoked = await invitationServices.invitations.revoke(
          auth.actor.workspaceId,
          invitationId,
        );
        if (!revoked) {
          // Unknown id, or an id from another workspace: the workspace list
          // is the ownership check, and both leave through one door.
          sendError(response, apiError("not_found", NOT_FOUND_MESSAGE));
          return;
        }
        await invitationServices.audit.record({
          workspaceId: auth.actor.workspaceId,
          actorUserId: auth.actor.userId,
          action: "invite.revoke",
          targetType: "invitation",
          targetId: invitationId,
        });
        sendJson(response, 200, { revoked: true });
        return;
      }

      case "POST /v1/invitations/:id/regenerate": {
        if (invitationPorts === undefined || invitationServices === undefined) {
          sendError(
            response,
            apiError("unsupported", "invitations are not available on this server"),
          );
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        // Regeneration mints, so it is gated like a mint.
        const decision = authorize(auth.actor, "invite.create", {
          kind: "invite",
          workspaceId: auth.actor.workspaceId,
        });
        if (!decision.allowed) {
          sendError(response, apiError("forbidden", FORBIDDEN_MESSAGE));
          return;
        }
        const invitationId = invitationIdOf(matched.id);
        if (invitationId === undefined) {
          sendError(response, apiError("invalid_request", "the invitation id is not valid"));
          return;
        }
        const result = await invitationServices.invitations.regenerate({
          workspaceId: auth.actor.workspaceId,
          invitationId,
          actor: auth.actor.userId,
        });
        if (!result.ok) {
          sendError(
            response,
            result.reason === "not_found"
              ? apiError("not_found", NOT_FOUND_MESSAGE)
              : apiError("invalid_request", "the invitation request is not valid"),
          );
          return;
        }
        await invitationServices.audit.record({
          workspaceId: auth.actor.workspaceId,
          actorUserId: auth.actor.userId,
          action: "invite.create",
          targetType: "invitation",
          targetId: result.invitation.invitationId,
          metadata: { role: result.invitation.role },
        });
        sendJson(response, 201, createdBody(result.invitation));
        return;
      }

      case "POST /v1/invitations/preview": {
        if (invitationPorts === undefined || invitationServices === undefined) {
          sendError(
            response,
            apiError("unsupported", "invitations are not available on this server"),
          );
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        // No `authorize` here, deliberately. The caller is authenticated but
        // is not yet a member, so there is no membership for the action
        // matrix to check — every decision would deny. Preview is gated by
        // possession of the token alone. Do not "fix" this by adding an
        // authorize call: it can never pass.
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const token = parseTokenBody(body.value);
        if (token === undefined) {
          sendError(response, apiError("invalid_request", "the preview body is not valid"));
          return;
        }
        const preview = await invitationServices.invitations.preview(token);
        if (preview === undefined) {
          // Unknown, revoked, expired and exhausted previews are one answer.
          sendError(response, apiError("not_found", NOT_FOUND_MESSAGE));
          return;
        }
        sendJson(response, 200, preview);
        return;
      }

      case "POST /v1/invitations/accept": {
        if (invitationPorts === undefined || invitationServices === undefined) {
          sendError(
            response,
            apiError("unsupported", "invitations are not available on this server"),
          );
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        // The other token-gated route: per actor and per action, because this
        // is where a guessed token would be tried.
        if (!acceptLimiter.check(`invite.accept ${auth.actor.userId}`)) {
          sendError(response, apiError("rate_limited", "too many attempts; try again later"));
          return;
        }
        // No `authorize` here, deliberately — see the preview case. The
        // acceptor has no membership yet, so the matrix has nothing to
        // authorize against; possession of the token is the gate, and the
        // atomic accept in the port is what makes it safe.
        const body = await readJsonBody(request);
        if (!body.ok) {
          sendError(response, apiError("invalid_request", "the body is not valid JSON"));
          return;
        }
        const token = parseTokenBody(body.value);
        if (token === undefined) {
          sendError(response, apiError("invalid_request", "the accept body is not valid"));
          return;
        }
        const result = await invitationServices.invitations.accept(token, auth.actor.userId);
        if (!result.ok) {
          // Unknown, expired, revoked and exhausted invites are one case:
          // one code, one message, no reason.
          sendError(response, apiError("forbidden", INVITATION_UNUSABLE_MESSAGE));
          return;
        }
        await invitationServices.audit.record({
          workspaceId: result.invitation.workspaceId,
          actorUserId: auth.actor.userId,
          action: "invite.accept",
          targetType: "invitation",
          targetId: result.invitation.invitationId,
          metadata: { role: result.invitation.role },
        });
        sendJson(response, 200, {
          workspaceId: result.invitation.workspaceId,
          role: result.invitation.role,
        });
        return;
      }

      case "POST /v1/members/:userId/remove": {
        if (invitationPorts === undefined || invitationServices === undefined) {
          sendError(
            response,
            apiError("unsupported", "invitations are not available on this server"),
          );
          return;
        }
        const auth = await authenticateRequest(request);
        if (!auth.ok) {
          sendError(response, auth.response);
          return;
        }
        const decision = authorize(auth.actor, "member.remove", {
          kind: "member",
          workspaceId: auth.actor.workspaceId,
        });
        if (!decision.allowed) {
          sendError(response, apiError("forbidden", FORBIDDEN_MESSAGE));
          return;
        }
        const memberId = userIdSchema.safeParse(matched.id);
        if (!memberId.success) {
          sendError(response, apiError("invalid_request", "the member id is not valid"));
          return;
        }
        const membership = await options.ports.memberships.findMembership(
          memberId.data,
          auth.actor.workspaceId,
        );
        if (membership === undefined || membership.removedAt !== undefined) {
          sendError(response, apiError("not_found", NOT_FOUND_MESSAGE));
          return;
        }
        const at = now().toISOString();
        await invitationPorts.membershipWrites.removeMembership(
          memberId.data,
          auth.actor.workspaceId,
          at,
        );
        // Immediate revocation, the CP2.3 requirement: every device the
        // removed member holds in THIS workspace dies now, not at the next
        // token refresh. Devices in other workspaces are none of this
        // removal's business.
        const owned = await options.ports.devices.listDevicesForUser(memberId.data);
        await Promise.all(
          owned
            .filter(
              (device) =>
                device.workspaceId === auth.actor.workspaceId && device.revokedAt === undefined,
            )
            .map((device) => options.ports.devices.revokeDevice(device.deviceId, at)),
        );
        await invitationServices.audit.record({
          workspaceId: auth.actor.workspaceId,
          actorUserId: auth.actor.userId,
          action: "member.remove",
          targetType: "member",
          targetId: memberId.data,
          metadata: { role: membership.role },
        });
        sendJson(response, 200, { removed: true });
        return;
      }

      default: {
        sendError(response, apiError("not_found", "the route is not known"));
        return;
      }
    }
  };

  return createServer((request, response) => {
    route(request, response).catch(() => {
      if (response.headersSent) {
        response.end();
        return;
      }
      sendError(response, apiError("internal", "the request could not be completed"));
    });
  });
};
