/**
 * The front door's half of authentication.
 *
 * Nothing here knows where accounts live. The browser talks to `/bff/auth/*`,
 * which are this app's own routes; the account service, its key and its token
 * format stop at the BFF. That is why there is no identity SDK in this tree: a
 * browser client exists to hold a session in JavaScript, and the whole design
 * here is that it never does.
 *
 * The session itself is not stored either. It is a pair of httpOnly cookies the
 * page cannot read, so "am I signed in?" is a question only the server can
 * answer — `currentUser()` asks it.
 */

/**
 * Who is signed in.
 *
 * An id and nothing else, because that is all the server knows to tell: the
 * account service hands the BFF a user id, and a page that needs the address
 * has the one the form collected. Copying it into the session would be a second
 * place the identity is stored and a second place it can be wrong.
 */
export interface SessionUser {
  readonly id: string;
}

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

/**
 * The server's codes, said the way a person reads them.
 *
 * These are the BFF's vocabulary, not a provider's: it writes the sentence for
 * the thing the page was doing, because the account service refuses a wrong
 * password and a spent code with the same flat `unauthorized` and is right to.
 */
const MESSAGES: Readonly<Record<string, string>> = {
  invalid_credentials: "That email and password do not match an account.",
  invalid_code: "That code is not right, or it has expired.",
  weak_password: "Choose a longer password — at least 12 characters.",
  rate_limited: "Too many attempts. Wait a minute and try again.",
  csrf_failed: "This page is out of date. Reload it and try again.",
  identity_unreachable: "The account service could not be reached. Try again.",
  unsupported: "Accounts are not available on this server.",
  api_unreachable: "The server could not reach its API. Try again.",
  no_session: "Sign in to continue.",
  invalid_request: "Check what you entered and try again.",
  malformed_identity: "The server answered without an identity. Try again.",
  invalid_json: "This page sent something the server could not read. Reload it.",
  offline: "Could not reach the server. Check your connection.",
  unknown: "Something went wrong. Try again.",
  // The provider leg. These arrive as `?error=` on the sign-in page, because the
  // callback answers with a redirect: it has no form to report into.
  oauth_denied: "GitHub sign-in was cancelled. Try again, or use your email and password.",
  oauth_incomplete: "That sign-in did not finish. Start it again from this page.",
  oauth_failed: "GitHub sign-in did not complete. Try again, or use your email and password.",
  oauth_unavailable: "GitHub sign-in is not set up on this server. Use your email and password.",
  credential_exists: "That address already has a password. Sign in with it instead.",
  unconfirmed_identity: "GitHub did not confirm an email address for that account.",
  federation_unavailable: "GitHub sign-in is not set up on this server. Use your email and password.",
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
    throw new SessionError(0, "offline", MESSAGES.offline ?? "Could not reach the server.");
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
  let message = MESSAGES.unknown ?? "Something went wrong. Try again.";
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

const identityOf = async (response: Response): Promise<SessionUser> => {
  const body = (await response.json()) as { user?: SessionUser };
  if (body.user === undefined) {
    throw new SessionError(502, "malformed_identity", "The server answered without an identity.");
  }
  return body.user;
};

export const signIn = async (email: string, password: string): Promise<SessionUser> => {
  await ensureCsrf();
  const response = await post("/bff/auth/sign-in", { email, password });
  if (!response.ok) throw await failure(response);
  return identityOf(response);
};

export interface SignUpInput {
  readonly email: string;
  readonly password: string;
  readonly firstName?: string;
  readonly lastName?: string;
}

/**
 * Creates an unverified account and mails a code.
 *
 * It cannot return a session, and that is the design rather than a limitation:
 * the account service creates the account unverified and refuses to mint a
 * device until the address is proved. So the answer is always "check your
 * inbox" — including for an address that already has an account, which is why
 * the form cannot be used to find out who is registered.
 */
export const signUp = async (input: SignUpInput): Promise<void> => {
  await ensureCsrf();
  const response = await post("/bff/auth/sign-up", {
    email: input.email,
    password: input.password,
    ...(input.firstName === undefined ? {} : { firstName: input.firstName }),
    ...(input.lastName === undefined ? {} : { lastName: input.lastName }),
  });
  if (!response.ok) throw await failure(response);
};

/** Spends the six-digit code. Succeeding signs the person in. */
export const verifyEmail = async (email: string, code: string): Promise<SessionUser> => {
  await ensureCsrf();
  const response = await post("/bff/auth/verify-email", { email, code });
  if (!response.ok) throw await failure(response);
  return identityOf(response);
};

/** Sends the code again. Answers the same for an address with no account. */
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

/**
 * Where the provider button points.
 *
 * A plain `href`, not a fetch: the answer is a 302 to GitHub, and a navigation is
 * the only thing that can follow it. The link carries the provider name so the
 * BFF can check it against its own closed set before redirecting anywhere.
 */
export const OAUTH_START = "/bff/auth/oauth/start?provider=github";

/**
 * The provider leg's failure, said in a sentence, or `null`.
 *
 * The callback answers with a redirect rather than a body, so its refusals arrive
 * as `?error=` on this page. They are read once at mount rather than cleaned out
 * of the URL: the parameter is the only record of why the person is back here,
 * and a reload that quietly forgot it would leave an empty form and no reason.
 */
export const oauthError = (): string | null => {
  const code = queryParam("error");
  return code === null || code === "" ? null : messageFor(code, MESSAGES.unknown ?? "Something went wrong.");
};
