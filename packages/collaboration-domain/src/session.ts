import {
  type SessionId,
  sessionIdSchema,
  type UserId,
  userIdSchema,
  type WorkspaceId,
  type WorkspaceRole,
  workspaceIdSchema,
  workspaceRoleSchema,
} from "@codehaven/contracts";

/**
 * The one logical session two or more lanes share: who is in it, what the
 * bounded goal is, and the single base commit both lanes start from.
 *
 * Membership is a fixture table here. Workspace membership, roles, revocation,
 * and human authorization stay CP2; this module only keeps the record honest
 * about shape.
 */
export type SessionPrincipal = {
  readonly userId: UserId;
  readonly role: WorkspaceRole;
};

export type SessionRecord = {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  /** The bounded shared summary. */
  readonly goal: string;
  /** The one base both lanes start from. */
  readonly baseCommit: string;
  readonly principals: readonly SessionPrincipal[];
  readonly state: "open" | "closed";
  readonly createdAt: string;
};

export type SessionInput = Omit<SessionRecord, "state" | "createdAt">;

export const GOAL_MAX_LENGTH = 500;

export type SessionRejectionCode =
  | "invalid-session"
  | "empty-principals"
  | "duplicate-principal"
  | "invalid-goal"
  | "invalid-base-commit";

export type SessionResult<T> =
  | { readonly status: "ok"; readonly value: T }
  | { readonly status: "rejected"; readonly code: SessionRejectionCode };

const BASE_COMMIT_PATTERN = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/;

const resultOk = <T>(value: T): SessionResult<T> => ({ status: "ok", value });

const resultError = <T>(code: SessionRejectionCode): SessionResult<T> => ({
  status: "rejected",
  code,
});

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isValidPrincipal = (value: unknown): value is SessionPrincipal =>
  isPlainObject(value) &&
  userIdSchema.safeParse(value.userId).success &&
  workspaceRoleSchema.safeParse(value.role).success;

const isValidBaseCommit = (value: unknown): boolean =>
  typeof value === "string" && BASE_COMMIT_PATTERN.test(value);

/**
 * Ordered validation: identity first, then membership, then the goal, then the
 * base commit. An input that breaks several rules reports the earliest one, so
 * a caller fixing rejections fixes them in the order the record is built.
 */
export const createSession = (
  input: SessionInput,
  now: () => string,
): SessionResult<SessionRecord> => {
  if (
    !isPlainObject(input) ||
    !workspaceIdSchema.safeParse(input.workspaceId).success ||
    !sessionIdSchema.safeParse(input.sessionId).success ||
    !Array.isArray(input.principals) ||
    !input.principals.every(isValidPrincipal)
  ) {
    return resultError("invalid-session");
  }
  if (input.principals.length === 0) return resultError("empty-principals");
  if (
    new Set(input.principals.map((principal) => principal.userId)).size !== input.principals.length
  ) {
    return resultError("duplicate-principal");
  }
  if (
    typeof input.goal !== "string" ||
    input.goal.length < 1 ||
    input.goal.length > GOAL_MAX_LENGTH
  ) {
    return resultError("invalid-goal");
  }
  if (!isValidBaseCommit(input.baseCommit)) return resultError("invalid-base-commit");
  return resultOk({
    workspaceId: input.workspaceId,
    sessionId: input.sessionId,
    goal: input.goal,
    baseCommit: input.baseCommit,
    principals: input.principals.map((principal) => ({ ...principal })),
    state: "open",
    createdAt: now(),
  });
};

/**
 * Closing is idempotent: an open session closes once, and a closed session is
 * returned unchanged. The record is never mutated and `createdAt` keeps naming
 * the moment the session was opened — this record carries no field for the
 * closing moment, so the injected clock stays unused here and is taken only
 * for signature parity with the package's other mutations.
 */
export const closeSession = (
  record: SessionRecord,
  _now: () => string,
): SessionResult<SessionRecord> => {
  if (record.state === "closed") return resultOk(record);
  return resultOk({ ...record, state: "closed" });
};

export const isSessionPrincipal = (record: SessionRecord, userId: UserId): boolean =>
  record.principals.some((principal) => principal.userId === userId);

export const sessionPrincipal = (
  record: SessionRecord,
  userId: UserId,
): SessionPrincipal | undefined =>
  record.principals.find((principal) => principal.userId === userId);
