/**
 * The transport both halves of the client share.
 *
 * `session.ts` talks to `/bff/auth/*`; `api.ts` talks to `/bff/api/*`. They
 * differ in vocabulary, not in plumbing. Both need the cookies attached (they
 * are httpOnly, so `credentials` is the only way the browser sends them), both
 * need the readable half of the CSRF double submit, and both must turn the
 * server's `{ code, message }` envelope into one error type — otherwise a page
 * has to know which half refused it before it can print the reason.
 *
 * The two things that must never be written twice are here for that reason:
 * the cookie names and the error class. A second copy of either would drift,
 * and the failure mode of a drifted cookie name is silent.
 */

/** What a failed call looks like to a page: a status, a code, and a line to show. */
export class SessionError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "SessionError";
    this.status = status;
    this.code = code;
  }
}

/**
 * The readable half of the double submit. It is set by the BFF on the first
 * `GET /bff/auth/session`; if it is missing a state-changing call is refused
 * with 403, so `ensureCsrf` runs before anything that writes.
 */
const CSRF_COOKIES = ["ch_csrf", "__Host-ch_csrf"] as const;

export const readCookie = (name: string): string | null => {
  if (typeof document === "undefined") return null;
  for (const part of document.cookie.split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    if (part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return null;
};

export const csrfToken = (): string | null => {
  for (const name of CSRF_COOKIES) {
    const value = readCookie(name);
    if (value !== null && value !== "") return value;
  }
  return null;
};

/** The one offline sentence, so a dropped connection reads the same everywhere. */
export const OFFLINE = "Could not reach the server. Check your connection.";

/**
 * The sentences both halves of the client say the same way.
 *
 * These are the codes the BFF and the API both answer with, and the wording is
 * one decision, not two: a person told "Sign in to continue" on the sign-in
 * page must not be told something else on the account page. Each half keeps
 * its own vocabulary for the codes only it answers, and spreads these for the
 * ones it shares — so a sentence is written once, in the module both halves
 * already import.
 */
export const SHARED_MESSAGES = {
  no_session: "Sign in to continue.",
  invalid_request: "Check what you entered and try again.",
  csrf_failed: "This page is out of date. Reload it and try again.",
  api_unreachable: "The server could not reach its API. Try again.",
  unknown: "Something went wrong. Try again.",
} as const;

export const request = async (path: string, init: RequestInit = {}): Promise<Response> => {
  try {
    return await fetch(path, {
      // The session cookies must travel; they are httpOnly, so `credentials` is
      // the only way the browser will attach them.
      credentials: "same-origin",
      ...init,
    });
  } catch {
    throw new SessionError(0, "offline", OFFLINE);
  }
};

/**
 * Fetch a CSRF cookie if the page does not have one yet. Safe to call twice.
 *
 * `send` calls this itself, so a page cannot forget it; it is exported because
 * the auth half asks at boot anyway, and asking twice is a no-op.
 */
export const ensureCsrf = async (): Promise<void> => {
  if (csrfToken() !== null) return;
  await request("/bff/auth/session").catch(() => undefined);
};

/**
 * A state-changing call: JSON in, the CSRF header attached.
 *
 * The header is read after `ensureCsrf` rather than at import time because the
 * cookie is issued by the server after this module loads — and a first write on
 * a fresh page would otherwise carry no header at all.
 */
export const send = async (path: string, method: string, body: unknown): Promise<Response> => {
  await ensureCsrf();
  const token = csrfToken();
  return request(path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token === null ? {} : { "x-csrf-token": token }),
    },
    body: JSON.stringify(body),
  });
};

/**
 * The server's `{ code, message }` envelope, as one error.
 *
 * `messages` is the caller's own vocabulary: the BFF writes sentences for the
 * auth routes, the API writes them for its own. A code the caller did not
 * anticipate still carries the server's message, which is why the fallback is
 * the body's line and not a generic one.
 */
export const failure = async (
  response: Response,
  messages: Readonly<Record<string, string>>,
): Promise<SessionError> => {
  let code = "unknown";
  let message = messages.unknown ?? SHARED_MESSAGES.unknown;
  try {
    const body = (await response.json()) as { code?: unknown; message?: unknown };
    if (typeof body.code === "string") code = body.code;
    if (typeof body.message === "string" && body.message !== "") message = body.message;
  } catch {
    // A body that is not JSON is not worth guessing at.
  }
  return new SessionError(response.status, code, messages[code] ?? message);
};
