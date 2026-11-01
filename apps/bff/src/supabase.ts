/**
 * Supabase GoTrue, spoken directly.
 *
 * There is no Supabase SDK anywhere in this project, on purpose. The browser never
 * holds a token — the BFF keeps both tokens in httpOnly cookies and calls GoTrue
 * server-side, so `@supabase/supabase-js` would only be a second, redundant client
 * on the wrong side of the trust boundary. Four REST calls are cheaper to own than
 * a dependency that exists to manage a session the browser must never see.
 */

export interface SessionUser {
  readonly id: string;
  readonly email: string;
}

export interface SupabaseSession {
  readonly accessToken: string;
  readonly refreshToken: string;
  /** Epoch milliseconds. GoTrue sends `expires_at` in seconds. */
  readonly expiresAt: number;
  readonly user: SessionUser;
}

export interface SignUpResult {
  readonly status: "verification_required" | "signed_in";
  /** Present only when email confirmation is disabled for the project. */
  readonly session: SupabaseSession | null;
}

export interface SignUpInput {
  readonly email: string;
  readonly password: string;
  readonly firstName?: string;
  readonly lastName?: string;
}

export interface AuthPort {
  signUp(input: SignUpInput): Promise<SignUpResult>;
  signIn(email: string, password: string): Promise<SupabaseSession>;
  refresh(refreshToken: string): Promise<SupabaseSession>;
  signOut(accessToken: string): Promise<void>;
  /** Confirms a sign-up with the numeric token from the email. Returns a session. */
  verifyEmail(email: string, token: string): Promise<SupabaseSession>;
  /** Sends the confirmation email again. GoTrue answers 200 with no body. */
  resendConfirmation(email: string): Promise<void>;
  /**
   * Finishes an OAuth sign-in. The `authCode` arrives on the callback URL and the
   * `codeVerifier` never left this server, which is what binds the two together.
   */
  exchangeCode(authCode: string, codeVerifier: string): Promise<SupabaseSession>;
}

/** The providers this app offers. An unlisted name is refused before any redirect. */
export const OAUTH_PROVIDERS = ["github"] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

export const isOAuthProvider = (value: string): value is OAuthProvider =>
  (OAUTH_PROVIDERS as readonly string[]).includes(value);

export interface AuthorizeOptions {
  readonly supabaseUrl: string;
  readonly provider: OAuthProvider;
  /** Where the provider sends the person back to. Must be allow-listed in Supabase. */
  readonly redirectTo: string;
  readonly codeChallenge: string;
}

/**
 * The provider hand-off URL.
 *
 * PKCE, not the implicit flow: implicit returns the session in the URL fragment,
 * which the browser can read — exactly the token this design keeps in httpOnly
 * cookies. With PKCE the browser only ever receives a code it cannot spend,
 * because the verifier is a cookie the page cannot read.
 */
export const authorizeUrl = ({
  supabaseUrl,
  provider,
  redirectTo,
  codeChallenge,
}: AuthorizeOptions): string => {
  const url = new URL("/auth/v1/authorize", supabaseUrl);
  url.searchParams.set("provider", provider);
  url.searchParams.set("redirect_to", redirectTo);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "s256");
  return url.toString();
};

/** A failure with the HTTP status the browser should see, and a code it can branch on. */
export class AuthError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AuthError";
    this.status = status;
    this.code = code;
  }
}

/**
 * GoTrue answers 400 for most rejections, including a wrong password. The status
 * is not decoration: a client that branches on it would read "bad request" as a
 * malformed form rather than a failed sign-in. Known codes get their real status.
 */
const STATUS_OF: Readonly<Record<string, number>> = {
  invalid_credentials: 401,
  email_not_confirmed: 401,
  phone_not_confirmed: 401,
  invalid_token: 401,
  otp_expired: 401,
  session_not_found: 401,
  no_authorization: 401,
  user_already_exists: 409,
  email_exists: 409,
  weak_password: 422,
  over_request_rate_limit: 429,
  over_email_send_rate_limit: 429,
  over_sms_send_rate_limit: 429,
};

const statusFor = (code: string, upstream: number): number => {
  // A rate limit must survive as 429: the page has a state for it, and any other
  // status turns "wait a minute" into "something is broken".
  if (upstream === 429) return 429;
  const known = STATUS_OF[code];
  if (known !== undefined) return known;
  // A provider-side failure is not this server's fault, so it is not a 500.
  if (upstream >= 500) return 502;
  return upstream === 401 ? 401 : 400;
};

interface GoTrueUser {
  readonly id?: unknown;
  readonly email?: unknown;
}

interface GoTrueSessionBody {
  readonly access_token?: unknown;
  readonly refresh_token?: unknown;
  readonly expires_at?: unknown;
  readonly expires_in?: unknown;
  readonly user?: GoTrueUser;
}

interface GoTrueErrorBody {
  readonly error_code?: unknown;
  readonly error?: unknown;
  readonly error_description?: unknown;
  readonly msg?: unknown;
  readonly message?: unknown;
}

const asString = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

/**
 * GoTrue answers with `error_code`/`msg` on some paths and `error`/
 * `error_description` on others. Both are read; neither is trusted to exist.
 */
const errorCodeOf = (body: GoTrueErrorBody): string | null =>
  asString(body.error_code) ?? asString(body.error) ?? null;

const messageOf = (body: GoTrueErrorBody): string | null =>
  asString(body.msg) ?? asString(body.message) ?? asString(body.error_description) ?? null;

const toSession = (body: GoTrueSessionBody): SupabaseSession => {
  const accessToken = asString(body.access_token);
  const refreshToken = asString(body.refresh_token);
  const id = asString(body.user?.id);
  const email = asString(body.user?.email);
  if (accessToken === null || refreshToken === null || id === null || email === null) {
    throw new AuthError(502, "malformed_identity", "the identity provider returned an incomplete session");
  }
  const expiresAt =
    typeof body.expires_at === "number"
      ? body.expires_at * 1000
      : Date.now() + (typeof body.expires_in === "number" ? body.expires_in * 1000 : 3_600_000);
  return { accessToken, refreshToken, expiresAt, user: { id, email } };
};

export interface GoTrueOptions {
  readonly url: string;
  readonly publishableKey: string;
  /** Injected so tests never touch the network. */
  readonly fetch?: typeof globalThis.fetch;
}

export const createGoTrue = ({ url, publishableKey, fetch: fetchImpl }: GoTrueOptions): AuthPort => {
  const doFetch = fetchImpl ?? globalThis.fetch;
  const base = url.replace(/\/+$/, "");

  const call = async (path: string, init: RequestInit & { readonly token?: string }): Promise<unknown> => {
    const headers: Record<string, string> = {
      apikey: publishableKey,
      "content-type": "application/json",
    };
    if (init.token !== undefined) headers.authorization = `Bearer ${init.token}`;

    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, { ...init, headers });
    } catch {
      // A network failure is not the user's fault and must not read as a bad password.
      throw new AuthError(503, "identity_unreachable", "the identity provider could not be reached");
    }

    const text = await response.text();
    const body: unknown = text === "" ? {} : safeJson(text);

    if (!response.ok) {
      const detail = typeof body === "object" && body !== null ? (body as GoTrueErrorBody) : {};
      const code = errorCodeOf(detail) ?? "identity_error";
      const message = messageOf(detail) ?? "the identity provider rejected the request";
      throw new AuthError(statusFor(code, response.status), code, message);
    }
    return body;
  };

  return {
    async signUp({ email, password, firstName, lastName }) {
      // `data` is GoTrue's `user_metadata`. Names are optional and only sent when
      // present, so a sign-up without them does not store two empty strings.
      const metadata: Record<string, string> = {};
      if (firstName !== undefined && firstName !== "") metadata.first_name = firstName;
      if (lastName !== undefined && lastName !== "") metadata.last_name = lastName;

      const body = (await call("/auth/v1/signup", {
        method: "POST",
        body: JSON.stringify({
          email,
          password,
          ...(Object.keys(metadata).length > 0 ? { data: metadata } : {}),
        }),
      })) as GoTrueSessionBody;

      // With confirmations on, GoTrue returns the user and no session. That is not a
      // failure: it means "check your email", which is a page this app already has.
      if (asString(body.access_token) === null) return { status: "verification_required", session: null };
      return { status: "signed_in", session: toSession(body) };
    },

    async signIn(email, password) {
      const body = (await call("/auth/v1/token?grant_type=password", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      })) as GoTrueSessionBody;
      return toSession(body);
    },

    async refresh(refreshToken) {
      const body = (await call("/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        body: JSON.stringify({ refresh_token: refreshToken }),
      })) as GoTrueSessionBody;
      return toSession(body);
    },

    async signOut(accessToken) {
      await call("/auth/v1/logout", { method: "POST", token: accessToken });
    },

    async verifyEmail(email, token) {
      // `type: "signup"` is the OTP confirmation path, which is why the email
      // template has to carry `{{ .Token }}` and not only `{{ .ConfirmationURL }}`.
      // The URL form lands on SITE_URL with the session in the fragment, which
      // would hand the browser a token this design exists to keep away from it.
      const body = (await call("/auth/v1/verify", {
        method: "POST",
        body: JSON.stringify({ type: "signup", email, token }),
      })) as GoTrueSessionBody;
      return toSession(body);
    },

    async resendConfirmation(email) {
      await call("/auth/v1/resend", {
        method: "POST",
        body: JSON.stringify({ type: "signup", email }),
      });
    },

    async exchangeCode(authCode, codeVerifier) {
      // GoTrue names the PKCE grant `pkce` and takes the code as `auth_code`.
      const body = (await call("/auth/v1/token?grant_type=pkce", {
        method: "POST",
        body: JSON.stringify({ auth_code: authCode, code_verifier: codeVerifier }),
      })) as GoTrueSessionBody;
      return toSession(body);
    },
  };
};

const safeJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
};
