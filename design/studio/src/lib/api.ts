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
 * Every workspace this person is a live member of.
 *
 * Answers `WorkspaceSummary` (`apps/api/src/ports.ts`), the same projection
 * `GET /v1/me` carries: identity, label and the caller's own role. The route has
 * no `authorize` step because the list is the caller's own memberships — there is
 * no resource outside their scope to check.
 */
export const readWorkspaces = (): Promise<{ workspaces: readonly WorkspaceSummary[] }> =>
  readJson("/bff/api/workspaces");

/**
 * Creates a workspace and answers the caller's owner membership with it.
 *
 * The name is 1..120 characters; the route mints the id, so a retried create is
 * a second workspace rather than a conflict. `role` is `"owner"` because
 * creating it is what makes the caller the owner.
 */
export const createWorkspace = (
  name: string,
): Promise<{ workspaceId: string; name: string; role: "owner" }> =>
  writeJson("/bff/api/workspaces", "POST", { name });

/**
 * Attaches this device's session to a workspace.
 *
 * The membership is the whole gate: a non-member and an unknown workspace are
 * one `forbidden` answer. Idempotent — the same two columns are rewritten — so a
 * reload may repeat it harmlessly.
 */
export const selectWorkspace = (
  workspaceId: string,
): Promise<{ workspaceId: string; role: WorkspaceRole }> =>
  writeJson(`/bff/api/workspaces/${workspaceId}/select`, "POST", {});

/**
 * The repository a workspace is linked to.
 *
 * Copies `repositoryLinkDto` (`apps/api/src/server.ts`) field for field. The
 * three provenance keys are omitted rather than nulled when a row was written
 * outside the confirmation route, which is why they are optional rather than
 * `| null`.
 */
export interface WorkspaceRepository {
  readonly remoteUrl: string;
  readonly defaultBranch: string;
  readonly confirmedAt?: string;
  readonly confirmedBy?: string;
  readonly confirmedHead?: string;
}

/** The link, or `null` when the workspace has never been linked to one. */
export const readRepository = (
  workspaceId: string,
): Promise<{ repository: WorkspaceRepository | null }> =>
  readJson(`/bff/api/workspaces/${workspaceId}/repository`);

/**
 * Links (or re-confirms) the workspace's repository. Owner-only.
 *
 * `remoteUrl` must already be canonical — the route refuses a raw remote, and the
 * canonicalisation happens at the bridge. `headCommit` is provenance, `null` when
 * the caller has none. A different repository is a `409` unless `replace` is
 * true: the route never silently overwrites one identity with another.
 */
export const updateRepository = (
  workspaceId: string,
  body: {
    readonly remoteUrl: string;
    readonly defaultBranch: string;
    readonly headCommit: string | null;
    readonly replace?: boolean;
  },
): Promise<{ repository: WorkspaceRepository }> =>
  writeJson(`/bff/api/workspaces/${workspaceId}/repository`, "POST", body);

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

/* -------------------------------------------------------------------------- */
/* Sessions                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * One session as the routes send it. Copies `sessionDto`.
 *
 * `state` is the lifecycle the store enforces and `closedAt` is omitted until the
 * session is ended, exactly as the DTO spreads it.
 */
export interface SessionRecord {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly goal: string;
  readonly baseCommit: string;
  readonly state: "open" | "closed";
  readonly createdBy: string;
  readonly createdAt: string;
  readonly closedAt?: string;
}

/**
 * One member's seat in a session. Copies `participantDto`.
 *
 * `role` is the role they joined as — a snapshot, not the live workspace role —
 * and `removedAt` is omitted while the seat is held.
 */
export interface Participant {
  readonly userId: string;
  readonly role: WorkspaceRole;
  readonly joinedAt: string;
  readonly removedAt?: string;
}

/** A session plus its seats: what a read, a create and an end all answer. */
export interface SessionView {
  readonly session: SessionRecord;
  readonly participants: readonly Participant[];
}

export const readSessions = (
  workspaceId: string,
): Promise<{ sessions: readonly SessionRecord[] }> =>
  readJson(`/bff/api/workspaces/${workspaceId}/sessions`);

/**
 * One session, with its participants.
 *
 * A session is addressed under its workspace rather than at `/sessions/:id` so
 * that a caller naming a session in a workspace they do not belong to is refused
 * before the store is asked whether the session exists.
 */
export const readSession = (workspaceId: string, sessionId: string): Promise<SessionView> =>
  readJson(`/bff/api/workspaces/${workspaceId}/sessions/${sessionId}`);

/**
 * Creates a session and answers it with its creator as the first participant.
 *
 * `sessionId` is the caller's, not the server's: a retry after a dropped
 * response answers a duplicate-key `conflict` instead of a second session.
 * `goal` and `baseCommit` are the two fields the fake provider needs before it
 * can start.
 */
export const createSession = (
  workspaceId: string,
  input: { readonly sessionId: string; readonly goal: string; readonly baseCommit: string },
): Promise<SessionView> =>
  writeJson(`/bff/api/workspaces/${workspaceId}/sessions`, "POST", input);

/** Ends a session. Idempotent at the service: a retried end answers 200, not 409. */
export const endSession = (workspaceId: string, sessionId: string): Promise<SessionView> =>
  writeJson(`/bff/api/workspaces/${workspaceId}/sessions/${sessionId}/end`, "POST", {});

/* -------------------------------------------------------------------------- */
/* Lanes and their events                                                     */
/* -------------------------------------------------------------------------- */

/**
 * One lane. Copies `laneDto`.
 *
 * `agentStatus` and `coordinationState` are reported separately and never merged:
 * the first is what the agent process is doing, the second is what the
 * coordination record permits. A single "busy" number would be a decision nobody
 * made.
 */
export interface LaneRecord {
  readonly laneId: string;
  readonly sessionId: string;
  readonly actorId: string;
  readonly providerId: "opencode" | "codex" | "claude-code" | "generic";
  /** `agentCapabilitiesSchema`: the manifest the lane registered, verbatim. */
  readonly capabilities: {
    readonly structuredEvents: boolean;
    readonly approvals: boolean;
    readonly cancellation: boolean;
    readonly resume: boolean;
    readonly hooks: boolean;
    readonly modelSelection: boolean;
    readonly transcriptExport: boolean;
    readonly localOnly: true;
    readonly memoryContext: boolean;
    readonly structuredMemoryProposals: boolean;
  };
  readonly agentStatus: "idle" | "working" | "waiting" | "interrupted";
  readonly coordinationState: "active" | "waiting" | "paused" | "released" | "completed";
  readonly joinedAt: string;
  /** Metadata only — the worktree's local path stays bridge-local. */
  readonly worktree?: {
    readonly label: string;
    readonly branch: string;
    readonly baseCommit: string;
    readonly state: "ready" | "missing" | "cleanup_pending";
  };
  readonly leftAt?: string;
}

/**
 * One stored lane event. Copies `laneEventDto`.
 *
 * The envelope plus the server's two facts: `laneSequence` is that lane's durable
 * cursor and `recordedAt` is the server's clock. `detail` is a bounded status
 * line, never a transcript, and both optional keys are omitted when absent.
 */
export interface LaneEventRecord {
  readonly eventId: string;
  readonly runId: string;
  readonly runSequence: number;
  readonly laneSequence: number;
  readonly type:
    | "browser_activity"
    | "session_started"
    | "status_changed"
    | "progress_summary"
    | "approval_waiting"
    | "files_changed"
    | "session_finished"
    | "session_error";
  readonly agentState: "queued" | "running" | "waiting-approval" | "blocked" | "completed" | "failed" | "cancelled";
  readonly occurredAt: string;
  readonly recordedAt: string;
  readonly detail?: string;
  readonly browserActivity?: "started" | "finished";
  readonly changedPaths?: readonly string[];
}

export const readLanes = (
  workspaceId: string,
  sessionId: string,
): Promise<{ lanes: readonly LaneRecord[] }> =>
  readJson(`/bff/api/workspaces/${workspaceId}/sessions/${sessionId}/lanes`);

/**
 * Joins a lane. `laneId` is the caller's, as every create here is.
 *
 * `capabilities` is passed through untouched: the service's contract check is the
 * only one, so this type says `unknown` rather than restating a rule that lives
 * in `@codehaven/contracts`.
 */
export const createLane = (
  workspaceId: string,
  sessionId: string,
  body: {
    readonly laneId: string;
    readonly providerId: LaneRecord["providerId"];
    readonly capabilities: unknown;
  },
): Promise<LaneRecord> =>
  writeJson(`/bff/api/workspaces/${workspaceId}/sessions/${sessionId}/lanes`, "POST", body);

/**
 * One page of a lane's durable events, from the server's default cursor.
 *
 * The route accepts `after` and `limit`; this call sends neither, so the default
 * page comes back. `latest` is the lane's highest sequence and `caughtUp` is the
 * server's answer to "am I done" — do not subtract the two by hand.
 */
export const readLaneEvents = (
  workspaceId: string,
  sessionId: string,
  laneId: string,
  options: { readonly after?: number; readonly limit?: number } = {},
): Promise<{
  events: readonly LaneEventRecord[];
  nextCursor: number;
  latest: number;
  caughtUp: boolean;
}> => {
  const query = new URLSearchParams();
  if (options.after !== undefined) query.set("after", String(options.after));
  if (options.limit !== undefined) query.set("limit", String(options.limit));
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  return readJson(`/bff/api/workspaces/${workspaceId}/sessions/${sessionId}/lanes/${laneId}/events${suffix}`);
};

/**
 * Reports what the agent process is doing.
 *
 * The closed set is the lane registry's; this route never moves
 * `coordinationState`, which the coordination engine owns. The answer is the lane
 * as the server now states it, not the status that was asked for.
 */
export const setLaneStatus = (
  workspaceId: string,
  sessionId: string,
  laneId: string,
  status: LaneRecord["agentStatus"],
): Promise<LaneRecord> =>
  writeJson(`/bff/api/workspaces/${workspaceId}/sessions/${sessionId}/lanes/${laneId}/status`, "POST", {
    status,
  });

/* -------------------------------------------------------------------------- */
/* Plan                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * One plan step. Copies `planStepDto`.
 *
 * `version` is on the wire because a step cannot be updated without it, and
 * `laneId` is omitted until the step is assigned to one.
 */
export interface PlanStep {
  readonly stepId: string;
  readonly sessionId: string;
  readonly ordinal: number;
  readonly title: string;
  readonly state: "pending" | "in_progress" | "done" | "blocked" | "abandoned";
  readonly version: number;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly laneId?: string;
}

/** One edge between two steps. Copies `dependencyDto`. */
export interface PlanDependency {
  readonly stepId: string;
  readonly dependsOnStepId: string;
  readonly createdAt: string;
}

/** The plan: every step, and the edges that order them. */
export const readPlan = (
  workspaceId: string,
  sessionId: string,
): Promise<{ steps: readonly PlanStep[]; dependencies: readonly PlanDependency[] }> =>
  readJson(`/bff/api/workspaces/${workspaceId}/sessions/${sessionId}/plan`);

/* -------------------------------------------------------------------------- */
/* Snapshots                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * One stored snapshot. Copies `snapshotMetadataSchema`
 * (`packages/contracts/src/schemas.ts`) exactly as the route serialises it.
 *
 * The four evidence fields are required-`| null`, not optional: the server always
 * answers them, and `null` means "that transition has not happened". `state` is
 * the fact; `reviewedBy` can still be null on a reviewed row when the reviewer's
 * user was deleted.
 */
export interface SnapshotRecord {
  readonly snapshotId: string;
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly laneId: string;
  readonly baseCommit: string;
  readonly commit: string;
  readonly tree: string;
  readonly ref: string;
  readonly authorId: string;
  readonly deviceId: string;
  readonly idempotencyKey: string;
  readonly createdAt: string;
  readonly state: "local" | "published" | "reviewed" | "applied" | "merged" | "conflicted";
  readonly reviewedBy: string | null;
  readonly appliedLaneId: string | null;
  readonly appliedResult: "ok" | "conflicted" | null;
  readonly resolvedAt: string | null;
}

/**
 * One lane's snapshots, newest first.
 *
 * The route clamps `limit` server-side; this call sends none, so the server's
 * default page comes back.
 */
export const listSnapshots = (
  workspaceId: string,
  sessionId: string,
  laneId: string,
): Promise<{ snapshots: readonly SnapshotRecord[] }> =>
  readJson(`/bff/api/workspaces/${workspaceId}/sessions/${sessionId}/lanes/${laneId}/snapshots`);

/**
 * Marks a published snapshot reviewed, and returns the row the server settled.
 *
 * The route answers `{ snapshot }`; it is unwrapped here, as the notification ack
 * is, because a caller only ever wants the one row.
 */
export const reviewSnapshot = async (
  workspaceId: string,
  sessionId: string,
  laneId: string,
  snapshotId: string,
): Promise<SnapshotRecord> => {
  const answer = await writeJson<{ snapshot: SnapshotRecord }>(
    `/bff/api/workspaces/${workspaceId}/sessions/${sessionId}/lanes/${laneId}/snapshots/${snapshotId}/review`,
    "POST",
    {},
  );
  return answer.snapshot;
};

/**
 * Records the target lane's local apply of a snapshot.
 *
 * `targetLaneId` is the lane that merged it; the source lane is in the path. The
 * route's schema requires `resultCode` and `conflictedPaths` to agree: `ok` names
 * no paths and `conflicted` names at least one.
 */
export const applySnapshot = async (
  workspaceId: string,
  sessionId: string,
  laneId: string,
  snapshotId: string,
  body: {
    readonly targetLaneId: string;
    readonly resultCode: "ok" | "conflicted";
    readonly conflictedPaths: readonly string[];
  },
): Promise<SnapshotRecord> => {
  const answer = await writeJson<{ snapshot: SnapshotRecord }>(
    `/bff/api/workspaces/${workspaceId}/sessions/${sessionId}/lanes/${laneId}/snapshots/${snapshotId}/apply`,
    "POST",
    body,
  );
  return answer.snapshot;
};

/**
 * Says the conflict a snapshot left in the target lane is settled.
 *
 * Only the target lane travels: the person who resolved the files owns that
 * worktree, and naming it lets the server check that without trusting the source
 * lane. `resolvedAt` on the answer is the server's clock.
 */
export const resolveSnapshot = async (
  workspaceId: string,
  sessionId: string,
  laneId: string,
  snapshotId: string,
  body: { readonly targetLaneId: string },
): Promise<SnapshotRecord> => {
  const answer = await writeJson<{ snapshot: SnapshotRecord }>(
    `/bff/api/workspaces/${workspaceId}/sessions/${sessionId}/lanes/${laneId}/snapshots/${snapshotId}/resolve`,
    "POST",
    body,
  );
  return answer.snapshot;
};

/* -------------------------------------------------------------------------- */
/* Invitations                                                                */
/* -------------------------------------------------------------------------- */

/**
 * One invitation as the list sends it. Copies `invitationSummary`.
 *
 * `revokedAt` and `acceptedAt` are omitted until they happen, so they are
 * optional rather than `| null`. There is deliberately no `token`: the list
 * describes an invitation without the one field that could spend it.
 */
export interface InvitationRecord {
  readonly invitationId: string;
  readonly createdBy: string;
  readonly role: WorkspaceRole;
  readonly expiresAt: string;
  readonly maxUses: number;
  readonly useCount: number;
  readonly revokedAt?: string;
  readonly acceptedAt?: string;
}

/**
 * What a mint (or a regenerate) answers. Copies `createdBody`.
 *
 * `token` is returned exactly once — it is not in the list, and the server stores
 * only its hash — so a page that does not show it now cannot show it later.
 */
export interface CreatedInvitation {
  readonly invitationId: string;
  readonly token: string;
  readonly role: WorkspaceRole;
  readonly expiresAt: string;
  readonly maxUses: number;
}

export const readInvitations = (): Promise<{ invitations: readonly InvitationRecord[] }> =>
  readJson("/bff/api/invitations");

/**
 * Mints an invitation into the caller's current workspace.
 *
 * The workspace is the session's, not a body field: the route refuses any body
 * key outside `role`/`expiresAt`/`maxUses`. `expiresAt` is required; `role`
 * defaults to `viewer` and `maxUses` to 1 server-side. Owner-only.
 */
export const createInvitation = (input: {
  readonly role?: WorkspaceRole;
  readonly expiresAt: string;
  readonly maxUses?: number;
}): Promise<CreatedInvitation> => writeJson("/bff/api/invitations", "POST", input);

/** Revokes one invitation. A gone id and another workspace's id are one `not_found`. */
export const revokeInvitation = (invitationId: string): Promise<{ revoked: boolean }> =>
  writeJson(`/bff/api/invitations/${invitationId}/revoke`, "POST", {});

/** Replaces an invitation's token and revokes the old one. Gated like a mint. */
export const regenerateInvitation = (invitationId: string): Promise<CreatedInvitation> =>
  writeJson(`/bff/api/invitations/${invitationId}/regenerate`, "POST", {});

/* -------------------------------------------------------------------------- */
/* Activity and presence                                                      */
/* -------------------------------------------------------------------------- */

/**
 * One durable activity event. Copies `activityEventDto`.
 *
 * `workspaceSequence` is the log's gapless cursor; `sessionSequence` is the
 * producer's own number and is omitted when the event belongs to no session.
 * `payload` is carried whole as `unknown`: it is constrained upstream to codes
 * and one bounded summary, and this client does not read into it.
 */
export interface ActivityEntry {
  readonly eventId: string;
  readonly actorId: string;
  readonly type: string;
  readonly schemaVersion: number;
  readonly workspaceSequence: number;
  readonly payload: unknown;
  readonly occurredAt: string;
  readonly recordedAt: string;
  readonly sessionId?: string;
  readonly sessionSequence?: number;
  readonly laneId?: string;
}

/**
 * The workspace's activity log, from the server's default cursor.
 *
 * The route accepts `after` and `limit`; this call sends neither, so the default
 * page comes back. `caughtUp` is the server's answer to "am I done" — the one
 * comparison worth not repeating in every page.
 */
export const readActivity = (
  workspaceId: string,
): Promise<{
  events: readonly ActivityEntry[];
  nextCursor: number;
  latest: number;
  caughtUp: boolean;
}> => readJson(`/bff/api/workspaces/${workspaceId}/activity`);

/**
 * One presence lease. Copies `presenceDto`.
 *
 * `expiresAt` travels because a client has to know when to beat again.
 * `sessionId` and `path` are omitted when the heartbeat named neither.
 */
export interface PresenceEntry {
  readonly userId: string;
  readonly seenAt: string;
  readonly expiresAt: string;
  readonly sessionId?: string;
  readonly path?: string;
}

export const readPresence = (
  workspaceId: string,
): Promise<{ presence: readonly PresenceEntry[] }> =>
  readJson(`/bff/api/workspaces/${workspaceId}/presence`);
