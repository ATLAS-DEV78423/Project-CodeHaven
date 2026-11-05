/**
 * The app's half of the API, as opposed to `session.ts`'s half of authentication.
 *
 * Every call here goes to `/bff/api/*`, never to the API's own origin. That is
 * not a convenience: `apps/api` sends no CORS headers, so a browser cannot reach
 * it cross-origin at all. The BFF serves this app and proxies the path with the
 * bearer attached, which is also why nothing in this file knows a token, a
 * header or an origin — only a path under `/bff/api`.
 *
 * A consequence worth stating: this module cannot leak a credential, because it
 * never holds one. The cookie is httpOnly and travels on its own.
 */

import { failure, request, send, SessionError, SHARED_MESSAGES } from "./http.ts";

export { SessionError };

/**
 * The API's codes, said the way a person reads them.
 *
 * Shorter than the auth list because the API is more specific: it already says
 * `not_found` and `conflict`, and the one it cannot say well is `forbidden` —
 * which covers "not a member", "wrong role" and "a user-scoped session" at once,
 * so the sentence names the likely cause rather than guessing the exact one.
 *
 * The codes the BFF answers with as well are not written here — they are
 * `SHARED_MESSAGES`, one copy in the module both halves import.
 */
const MESSAGES: Readonly<Record<string, string>> = {
  ...SHARED_MESSAGES,
  forbidden: "Your role does not allow that, or this session is not attached to the workspace.",
  not_found: "That workspace or member no longer exists.",
  conflict: "That change conflicts with the current state. Reload and try again.",
  unsupported: "This server does not have that feature turned on.",
  // The API's word for what the BFF calls `no_session`, and the same sentence:
  // one wording for "you are not signed in".
  unauthorized: SHARED_MESSAGES.no_session,
  internal_error: "The server could not complete the request. Try again.",
};

const fail = (response: Response): Promise<SessionError> => failure(response, MESSAGES);

/** A refusal is a value, not an exception, for reads: a page renders the absence. */
const readJson = async <T>(path: string): Promise<T> => {
  const response = await request(path);
  if (!response.ok) throw await fail(response);
  return (await response.json()) as T;
};

const writeJson = async <T>(path: string, method: string, body: unknown): Promise<T> => {
  const response = await send(path, method, body);
  if (!response.ok) throw await fail(response);
  return (await response.json()) as T;
};

/* -------------------------------------------------------------------------- */
/* Account                                                                    */
/* -------------------------------------------------------------------------- */

export interface Account {
  readonly userId: string;
  readonly email: string;
  /** `null` when the person has never set one; the page shows a placeholder. */
  readonly displayName: string | null;
  readonly emailVerified: boolean;
}

export const readAccount = (): Promise<Account> => readJson<Account>("/bff/api/account");

/**
 * Saves the display name.
 *
 * The route trims and refuses an empty name and anything over 80 characters, so
 * this does not pre-validate: the server is the authority and a client rule that
 * disagreed with it would be a second answer to the same question.
 *
 * The answer carries `displayName: string | null`, exactly as the route sends
 * it (`apps/api`, `PATCH /v1/account` answers `displayName: account.displayName
 * ?? null`). Typing it as a plain string would let a null reach a page that
 * assumes there is one.
 */
export const updateAccount = (displayName: string): Promise<{ userId: string; displayName: string | null }> =>
  writeJson("/bff/api/account", "PATCH", { displayName });

/* -------------------------------------------------------------------------- */
/* Workspaces and membership                                                  */
/* -------------------------------------------------------------------------- */

export type WorkspaceRole = "owner" | "editor" | "commenter" | "viewer";

export interface WorkspaceSummary {
  readonly workspaceId: string;
  readonly name: string;
  readonly role: WorkspaceRole;
}

export interface Me {
  readonly userId: string;
  /**
   * The workspace this *session* is attached to, or `null`.
   *
   * A session minted by sign-in is user-scoped: it carries no workspace until
   * one is selected, and `authorize` compares that value with the workspace in
   * the path. So this being `null` is why `resolveWorkspace` exists below.
   */
  readonly workspaceId: string | null;
  readonly workspaces: readonly WorkspaceSummary[];
}

export const readMe = (): Promise<Me> => readJson<Me>("/bff/api/me");

export interface Member {
  readonly userId: string;
  readonly role: WorkspaceRole;
  readonly displayName: string | null;
  readonly email: string | null;
  readonly joinedAt: string | null;
}

export const readMembers = (workspaceId: string): Promise<{ workspaceId: string; members: readonly Member[] }> =>
  readJson(`/bff/api/workspaces/${workspaceId}/members`);

/** The workspace a page is looking at, plus who is looking — one round trip's worth. */
export interface ActiveWorkspace {
  readonly workspaceId: string;
  readonly name: string;
  readonly role: WorkspaceRole;
  /** The caller's own id, so a roster can mark "you" without a second read. */
  readonly userId: string;
}

/**
 * The active workspace, attaching this session to one if it is not attached yet.
 *
 * A page inside a workspace has no workspace id in its URL — the app is a single
 * origin with history routing and no `/w/:id` segment — so "which workspace am I
 * looking at" is a question only the session can answer. When the session has
 * none, the first membership is the answer and `select` records it; the call is
 * idempotent (it rewrites the same two columns), so a reload repeats it harmlessly.
 *
 * `null` means the person belongs to no workspace, which is a state the app has
 * a page for rather than an error.
 */
export const resolveWorkspace = async (): Promise<ActiveWorkspace | null> => {
  const me = await readMe();
  if (me.workspaceId !== null) {
    const summary = me.workspaces.find((entry) => entry.workspaceId === me.workspaceId);
    // A session can outlive its membership: `me.workspaceId` is the device's
    // snapshot, and a removed member's device still points at the workspace.
    // The roster read would then answer 403, so report "no workspace" instead.
    if (summary === undefined) return null;
    return { ...summary, userId: me.userId };
  }
  const first = me.workspaces[0];
  if (first === undefined) return null;
  const selected = await writeJson<{ workspaceId: string; role: WorkspaceRole }>(
    `/bff/api/workspaces/${first.workspaceId}/select`,
    "POST",
    {},
  );
  return { ...first, role: selected.role, userId: me.userId };
};

/**
 * Changes a member's role.
 *
 * `owner` is deliberately not in the parameter type: the route refuses it with
 * 400 because a workspace has exactly one owner, set when it is created. The
 * type is the first place that is true, not the last.
 */
export const changeMemberRole = (
  workspaceId: string,
  userId: string,
  role: Exclude<WorkspaceRole, "owner">,
): Promise<{ workspaceId: string; userId: string; role: WorkspaceRole }> =>
  writeJson(`/bff/api/workspaces/${workspaceId}/members/${userId}/role`, "POST", { role });

/* -------------------------------------------------------------------------- */
/* Memory review                                                              */
/* -------------------------------------------------------------------------- */

/**
 * The wire shapes below mirror `memoryDto` and `notificationDto` in
 * `apps/api/src/server.ts` field for field, the same way `Account` and `Member`
 * mirror their routes.
 *
 * The studio is outside the pnpm workspace and cannot import
 * `@codehaven/contracts`, so these types are copies — and they are copies of a
 * shape that is asserted on the wire by `test/lib/api.test.ts` rather than
 * assumed. What they are NOT is a second rule: no authorization, status
 * transition or scope decision lives in this file. The server decides all of
 * that, refuses, and this half reports the refusal.
 */

export type MemoryScope =
  | "agent_private"
  | "user_private"
  | "session_shared"
  | "workspace_shared"
  | "portable_user";

export type MemoryKind =
  | "fact"
  | "decision"
  | "constraint"
  | "preference"
  | "handoff"
  | "lesson"
  | "episode";

/** The status vocabulary the log carries. `proposed` is the only one awaiting a person. */
export type MemoryStatus =
  | "proposed"
  | "approved"
  | "possibly_stale"
  | "stale"
  | "refreshed"
  | "superseded"
  | "rejected"
  | "archived";

export type MemoryActorKind = "user" | "agent" | "agent_instance" | "system";

export interface MemoryActorRef {
  readonly actorId: string;
  readonly kind: MemoryActorKind;
  readonly ownerUserId?: string;
}

/** A memory's provenance. `refId` is an id, so it is carried and never printed. */
export interface MemorySourceRef {
  readonly kind: string;
  readonly refId: string;
  readonly capturedAt: string;
  readonly contentHash?: string;
}

/**
 * Where a memory was read from.
 *
 * A discriminated union because the route sends one of five shapes and each has
 * different fields — a `file` anchor has a path, a `commit` anchor has a commit.
 * The page renders a label from it and nothing more: an anchor is a pointer, and
 * its content lives behind the route that authorizes reading the repository.
 */
export type MemoryAnchor =
  | { readonly kind: "file"; readonly path: string; readonly contentHash: string }
  | { readonly kind: "symbol"; readonly path: string; readonly symbol: string; readonly contentHash: string }
  | { readonly kind: "commit"; readonly commit: string }
  | { readonly kind: "test"; readonly testId: string; readonly resultCode: "passed" | "failed" | "skipped" }
  | { readonly kind: "session"; readonly sessionId: string };

export interface MemoryRecord {
  /** `memoryId`, not `id`: the route names which of a plan's ids this is. */
  readonly memoryId: string;
  readonly scope: MemoryScope;
  readonly kind: MemoryKind;
  readonly statement: string;
  readonly status: MemoryStatus;
  /** A number between 0 and 1 — the mock that preceded this rendered a string. */
  readonly confidence: number;
  readonly author: MemoryActorRef;
  readonly proposedBy?: MemoryActorRef;
  readonly sourceRefs: readonly MemorySourceRef[];
  readonly anchors: readonly MemoryAnchor[];
  readonly sessionId?: string;
  readonly supersedesMemoryId?: string;
  readonly conflictSetId?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * The memories this caller may read in one workspace.
 *
 * Every status the caller's policy reaches, not only the proposals: the route
 * filters by `canRead`, and deciding which of those rows are *waiting* is the
 * queue's business, not this call's. `sessionId` narrows to one session's memory.
 */
export const readWorkspaceMemories = (
  workspaceId: string,
  sessionId?: string,
): Promise<{ memories: readonly MemoryRecord[] }> =>
  readJson(
    `/bff/api/workspaces/${workspaceId}/memory${
      sessionId === undefined ? "" : `?sessionId=${encodeURIComponent(sessionId)}`
    }`,
  );

/**
 * The decisions the review queue offers.
 *
 * `archive` is a third value the route accepts and this client does not send: it
 * is a different act on a different button, and a page that never offers one
 * should never be able to make that request by accident.
 */
export type MemoryDecision = "approve" | "reject";

/**
 * The `reasonCode` each decision records.
 *
 * The route requires a non-empty reason, and the event that carries it caps the
 * field at 128 characters and screens it for credentials — so this is a code
 * naming where the decision came from, not a text box. A free-text reason would
 * put whatever a person typed into a log every agent replays.
 */
const DECISION_REASON: Readonly<Record<MemoryDecision, string>> = {
  approve: "review_queue_approve",
  reject: "review_queue_reject",
};

/**
 * Settles a proposal and returns the memory as the server now states it.
 *
 * The answer carries the settled `status`, and the caller paints that rather
 * than what it asked for: the route is owner-gated for a shared memory, so a
 * non-owner's request comes back as a refusal instead, and the queue must not
 * show a row that nothing approved.
 */
export const decideMemory = (
  workspaceId: string,
  memoryId: string,
  decision: MemoryDecision,
): Promise<MemoryRecord> =>
  writeJson(`/bff/api/workspaces/${workspaceId}/memory/${memoryId}/decision`, "POST", {
    decision,
    reasonCode: DECISION_REASON[decision],
  });

/* -------------------------------------------------------------------------- */
/* Notifications                                                              */
/* -------------------------------------------------------------------------- */

/** The closed set on the wire. A row of any other kind is a contract error, upstream. */
export type NotificationKind = "memory.review";

export interface NotificationRecord {
  readonly notificationId: string;
  readonly workspaceId: string;
  readonly recipientId: string;
  readonly kind: NotificationKind;
  readonly eventId: string;
  /** The id of the thing to look at — an address, never content. */
  readonly subjectId: string;
  readonly createdAt: string;
  /** `null` while unread, and the server's time once it is not. */
  readonly readAt: string | null;
}

/**
 * This person's notifications for one workspace.
 *
 * Read is addressed to the recipient, not to the workspace: the list is narrowed
 * per person in the query and in the table's policies, so what comes back is
 * only ever what was written for the caller.
 *
 * It is worth knowing what this call does on the way: the route drains the
 * delivery queue first, so asking for the list is also what moves a queued
 * notification along. A failed delivery is recorded on the row, not answered
 * here, so an empty list is not evidence the queue is healthy.
 */
export const readNotifications = (
  workspaceId: string,
): Promise<{ notifications: readonly NotificationRecord[] }> =>
  readJson(`/bff/api/workspaces/${workspaceId}/notifications`);

/** Marks one row read, and returns it as the server marked it. */
export const markNotificationRead = async (
  workspaceId: string,
  notificationId: string,
): Promise<NotificationRecord> => {
  const answer = await writeJson<{ notification: NotificationRecord }>(
    `/bff/api/workspaces/${workspaceId}/notifications/${notificationId}/read`,
    "POST",
    {},
  );
  return answer.notification;
};
