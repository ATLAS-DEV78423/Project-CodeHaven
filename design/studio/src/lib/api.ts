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
