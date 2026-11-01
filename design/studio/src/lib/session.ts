/**
 * The front door's half of authentication.
 *
 * Nothing here knows what Supabase is. The browser talks to `/bff/auth/*` and
 * `/bff/api/*`, which are this app's own routes; the provider, its key and its
 * token format stop at the BFF. That is why there is no `@supabase/supabase-js`
 * in this tree: a browser client exists to hold a session in JavaScript, and the
 * whole design here is that it never does.
 *
 * The session itself is not stored either. It is a pair of httpOnly cookies the
 * page cannot read, so "am I signed in?" is a question only the server can
 * answer — `currentUser()` asks it.
 */

export interface SessionUser {
  readonly id: string;
  readonly email: string;
}

export type SignUpOutcome = "signed_in" | "verification_required";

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
 * `GET /bff/auth/session`; if it is missing the POST is refused with 403, so
 * `ensureCsrf` runs before anything that changes state.
 */
const CSRF_COOKIES = ["ch_csrf", "__Host-ch_csrf"] as const;

const readCookie = (name: string): string | null => {
  if (typeof document === "undefined") return null;
  for (const part of document.cookie.split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    if (part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return null;
};

const csrfToken = (): string | null => {
  for (const name of CSRF_COOKIES) {
    const value = readCookie(name);
    if (value !== null && value !== "") return value;
  }
  return null;
};

const MESSAGES: Readonly<Record<string, string>> = {
  invalid_credentials: "That email and password do not match an account.",
  email_not_confirmed: "Confirm your address first — the link is in your inbox.",
  user_already_exists: "An account with that address already exists. Sign in instead.",
  weak_password: "Use at least 8 characters.",
  same_password: "Choose a password you have not used here before.",
  over_request_rate_limit: "Too many attempts. Wait a minute and try again.",
  over_email_send_rate_limit: "Too many emails sent. Wait a minute and try again.",
  identity_unreachable: "The sign-in service could not be reached. Try again.",
  otp_expired: "That code has expired. Ask for a new one.",
  invalid_token: "That code is not right. Check it and try again.",
  csrf_failed: "This page is out of date. Reload it and try again.",
};

const messageFor = (code: string, fallback: string): string => MESSAGES[code] ?? fallback;

const request = async (path: string, init: RequestInit = {}): Promise<Response> => {
  try {
    return await fetch(path, {
      // The session cookies must travel; they are httpOnly, so `credentials` is
      // the only way the browser will attach them.
      credentials: "same-origin",
      ...init,
    });
  } catch {
    throw new SessionError(0, "offline", "Could not reach the server. Check your connection.");
  }
};

const post = async (path: string, body: unknown): Promise<Response> => {
  const token = csrfToken();
  return request(path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token === null ? {} : { "x-csrf-token": token }),
    },
    body: JSON.stringify(body),
  });
};

const failure = async (response: Response): Promise<SessionError> => {
  let code = "unknown";
  let message = "Something went wrong. Try again.";
  try {
    const body = (await response.json()) as { code?: unknown; message?: unknown };
    if (typeof body.code === "string") code = body.code;
    if (typeof body.message === "string" && body.message !== "") message = body.message;
  } catch {
    // A body that is not JSON is not worth guessing at.
  }
  return new SessionError(response.status, code, messageFor(code, message));
};

/** Fetch a CSRF cookie if the page does not have one yet. Safe to call twice. */
export const ensureCsrf = async (): Promise<void> => {
  if (csrfToken() !== null) return;
  await request("/bff/auth/session").catch(() => undefined);
};

/**
 * Who is signed in, or `null`. This is the only question the app asks at boot,
 * and it is a network round trip by necessity: the answer is in a cookie the
 * page is not allowed to read.
 */
export const currentUser = async (): Promise<SessionUser | null> => {
  const response = await request("/bff/auth/session");
  if (response.status === 401) return null;
  if (!response.ok) throw await failure(response);
  const body = (await response.json()) as { user?: SessionUser };
  return body.user ?? null;
};

export const signIn = async (email: string, password: string): Promise<SessionUser> => {
  await ensureCsrf();
  const response = await post("/bff/auth/sign-in", { email, password });
  if (!response.ok) throw await failure(response);
  const body = (await response.json()) as { user?: SessionUser };
  if (body.user === undefined) {
    throw new SessionError(502, "malformed_reply", "The server answered without an identity.");
  }
  return body.user;
};

export interface SignUpInput {
  readonly email: string;
  readonly password: string;
  readonly firstName?: string;
  readonly lastName?: string;
}

export const signUp = async (input: SignUpInput): Promise<SignUpOutcome> => {
  await ensureCsrf();
  const response = await post("/bff/auth/sign-up", {
    email: input.email,
    password: input.password,
    ...(input.firstName === undefined ? {} : { firstName: input.firstName }),
    ...(input.lastName === undefined ? {} : { lastName: input.lastName }),
  });
  if (!response.ok) throw await failure(response);
  const body = (await response.json()) as { status?: SignUpOutcome };
  // Confirmations on means the provider created the user and withheld the session.
  return body.status === "signed_in" ? "signed_in" : "verification_required";
};

export const verifyEmail = async (email: string, token: string): Promise<SessionUser> => {
  await ensureCsrf();
  const response = await post("/bff/auth/verify-email", { email, token });
  if (!response.ok) throw await failure(response);
  const body = (await response.json()) as { user?: SessionUser };
  if (body.user === undefined) {
    throw new SessionError(502, "malformed_reply", "The server answered without an identity.");
  }
  return body.user;
};

export const resendConfirmation = async (email: string): Promise<void> => {
  await ensureCsrf();
  const response = await post("/bff/auth/resend", { email });
  if (!response.ok) throw await failure(response);
};

export const signOut = async (): Promise<void> => {
  await ensureCsrf();
  // A refusal here must still land the person on the signed-out page: the server
  // is the authority on the cookie, but the browser can always forget its own UI.
  await post("/bff/auth/sign-out", {}).catch(() => undefined);
};

/** A short, human line for an unknown thrown value. */
export const describe = (error: unknown): string =>
  error instanceof SessionError ? error.message : "Something went wrong. Try again.";

/**
 * Where an OAuth sign-in starts. It is a plain link target rather than a fetch:
 * the answer is a 302 to the provider, so this has to be a real navigation.
 */
export const OAUTH_START = "/bff/auth/oauth/start?provider=github";

const OAUTH_FAILURES: Readonly<Record<string, string>> = {
  oauth_denied: "Sign-in was cancelled at GitHub.",
  oauth_incomplete: "That sign-in link had expired. Try again.",
  oauth_failed: "GitHub sign-in did not complete. Try again.",
  provider_not_enabled: "GitHub sign-in is not enabled for this project yet.",
  identity_unreachable: "The sign-in service could not be reached. Try again.",
};

/** A message for a provider failure handed back on the query string. */
export const oauthError = (code: string): string =>
  OAUTH_FAILURES[code] ?? "GitHub sign-in did not complete. Try again.";

/**
 * A query parameter, or `null`.
 *
 * The address being confirmed travels in the URL rather than in storage: it
 * survives a reload of the verification page, it needs no cleanup, and it is the
 * person's own address on their own screen.
 */
export const queryParam = (key: string): string | null => {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(key);
};
