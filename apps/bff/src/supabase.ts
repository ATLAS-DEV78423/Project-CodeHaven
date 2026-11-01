/**
 * Supabase GoTrue, spoken directly — the provider hand-off, and nothing else.
 *
 * This file used to be the whole identity client: sign-up, sign-in, verify,
 * resend. All of that moved into `apps/api` (ADR-0009), because an account is a
 * row in this project's database with a six-digit code behind it, not a user in
 * a hosted provider. What is left is the one thing GoTrue alone can do: it holds
 * GitHub's client secret and speaks GitHub's protocol, so it is the only party
 * here that can finish an OAuth handshake and tell us which address GitHub
 * confirmed.
 *
 * That answer is the *input* to a session, never the session itself. GoTrue mints
 * a Supabase session too, and it is discarded on purpose: the browser would have
 * to carry it, and `apps/api` would not recognize it. The email crosses the
 * boundary instead, on a keyed assertion (ADR-0010).
 *
 * There is still no Supabase SDK. The browser never holds a token, the exchange
 * happens here, and `@supabase/supabase-js` would be a second client for a
 * session this server deliberately throws away.
 */

/**
 * The providers this app offers.
 *
 * A closed set, checked before any redirect: an unlisted name must not become a
 * `provider=` parameter handed to a third party, and `apps/api` refuses anything
 * outside its own copy of this list anyway.
 */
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
 * GoTrue answers 400 for most rejections. The status is not decoration: a client
 * that branched on it would read "bad request" as a malformed form rather than a
 * failed exchange. Known codes get their real status.
 */
const STATUS_OF: Readonly<Record<string, number>> = {
  invalid_request: 400,
  validation_failed: 400,
  invalid_grant: 401,
  invalid_token: 401,
  session_not_found: 401,
  no_authorization: 401,
  over_request_rate_limit: 429,
  over_email_send_rate_limit: 429,
};

const statusFor = (code: string, upstream: number): number => {
  if (upstream === 429) return 429;
  const known = STATUS_OF[code];
  if (known !== undefined) return known;
  // A provider-side failure is not this server's fault, so it is not a 500.
  if (upstream >= 500) return 502;
  return upstream === 401 ? 401 : 400;
};

interface GoTrueUser {
  readonly email?: unknown;
  readonly email_confirmed_at?: unknown;
  readonly confirmed_at?: unknown;
}

interface GoTrueSessionBody {
  readonly access_token?: unknown;
  readonly user?: GoTrueUser;
}

interface GoTrueErrorBody {
  readonly error_code?: unknown;
  readonly error?: unknown;
  readonly error_description?: unknown;
  readonly msg?: unknown;
  readonly message?: unknown;
}

const asString = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

/**
 * GoTrue answers with `error_code`/`msg` on some paths and `error`/
 * `error_description` on others. Both are read; neither is trusted to exist.
 */
const errorCodeOf = (body: GoTrueErrorBody): string | null =>
  asString(body.error_code) ?? asString(body.error) ?? null;

const messageOf = (body: GoTrueErrorBody): string | null =>
  asString(body.msg) ?? asString(body.message) ?? asString(body.error_description) ?? null;

/** What one finished handshake is allowed to tell the rest of this server. */
export interface OAuthIdentity {
  /** The address the provider confirmed. The only fact carried forward. */
  readonly email: string;
}

export interface OAuthPort {
  /**
   * Finishes an OAuth sign-in. The `authCode` arrives on the callback URL and the
   * `codeVerifier` never left this server, which is what binds the two together.
   */
  exchangeCode(authCode: string, codeVerifier: string): Promise<OAuthIdentity>;
}

export interface GoTrueOptions {
  readonly url: string;
  readonly publishableKey: string;
  /** Injected so tests never touch the network. */
  readonly fetch?: typeof globalThis.fetch;
}

export const createGoTrue = ({
  url,
  publishableKey,
  fetch: fetchImpl,
}: GoTrueOptions): OAuthPort => {
  const doFetch = fetchImpl ?? globalThis.fetch;
  const base = url.replace(/\/+$/, "");

  const call = async (path: string, body: unknown): Promise<unknown> => {
    const headers: Record<string, string> = {
      apikey: publishableKey,
      "content-type": "application/json",
    };

    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
    } catch {
      // A network failure is not the person's fault and must not read as a
      // refused sign-in. 503 names the thing that is actually wrong.
      throw new AuthError(
        503,
        "identity_unreachable",
        "the identity provider could not be reached",
      );
    }

    const text = await response.text();
    const parsed: unknown = text === "" ? {} : safeJson(text);

    if (!response.ok) {
      const detail =
        typeof parsed === "object" && parsed !== null ? (parsed as GoTrueErrorBody) : {};
      const code = errorCodeOf(detail) ?? "identity_error";
      const message = messageOf(detail) ?? "the identity provider rejected the request";
      throw new AuthError(statusFor(code, response.status), code, message);
    }
    return parsed;
  };

  return {
    async exchangeCode(authCode, codeVerifier) {
      // GoTrue names the PKCE grant `pkce` and takes the code as `auth_code`.
      const body = (await call("/auth/v1/token?grant_type=pkce", {
        auth_code: authCode,
        code_verifier: codeVerifier,
      })) as GoTrueSessionBody;

      // The Supabase session is read for one field and then dropped. Keeping the
      // access token would mean holding a credential for an identity this server
      // does not use.
      const email = asString(body.user?.email);
      const confirmed =
        asString(body.user?.email_confirmed_at) ?? asString(body.user?.confirmed_at) ?? null;
      if (email === null || confirmed === null) {
        // No confirmed address means no assertion worth making. An unconfirmed
        // email is a string GitHub or GoTrue may have typed, not a fact either
        // proved — and `apps/api` would mint a session on it.
        throw new AuthError(
          502,
          "unconfirmed_identity",
          "the identity provider did not confirm an email address",
        );
      }
      return { email };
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
