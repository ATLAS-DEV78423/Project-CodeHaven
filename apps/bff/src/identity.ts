/**
 * `apps/api`'s identity surface, spoken directly.
 *
 * The account lives in `apps/api`, not in a hosted provider: registration writes
 * a row, issues a six-digit challenge, and hands the code to a delivery port.
 * That is why this file has no `signup` that returns a session — `apps/api`
 * refuses to mint one before the address is proved, and the proof arrives on a
 * different route.
 *
 * The BFF is a client of those routes and nothing more. It holds no credential
 * of its own, adds no rule the API does not already enforce, and turns the
 * API's one terse `unauthorized` into the sentence the person actually needs —
 * which is the only judgement it makes, because the API refuses to say whether
 * an address has an account and this server has no business guessing.
 */

/** The pair `apps/api` mints, in the shape the cookie layer wants. */
export interface ApiSession {
  readonly userId: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  /** Epoch milliseconds. `apps/api` sends an ISO instant. */
  readonly expiresAt: number;
}

/** A refusal with the status the browser should see, and a code it can branch on. */
export class IdentityError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "IdentityError";
    this.status = status;
    this.code = code;
  }
}

export interface RegisterInput {
  readonly email: string;
  readonly password: string;
  /** One line, already joined by the caller: `apps/api` stores a single name. */
  readonly displayName?: string;
}

export interface IdentityPort {
  /**
   * Creates an unverified account and mails a code. It answers `void` because
   * the API's answer carries no identity: a fresh address and one that already
   * has an account get the same envelope, deliberately.
   */
  register(input: RegisterInput): Promise<void>;
  /** Spends the code and mints the first session for the account. */
  verifyEmail(input: { readonly email: string; readonly code: string }): Promise<ApiSession>;
  signIn(input: { readonly email: string; readonly password: string }): Promise<ApiSession>;
  /**
   * `null` means the API refused the token — unknown, expired, revoked or
   * replayed, which are one case there and one case here. A network failure
   * throws instead, because "the server is down" is not "you are signed out".
   */
  refresh(refreshToken: string): Promise<ApiSession | null>;
  /**
   * The account behind an access token, or `null` when the API refuses it.
   *
   * This is the only way to find out whether a token in a cookie is still good:
   * the cookie's own lifetime is a browser fact, not a server one.
   */
  me(accessToken: string): Promise<string | null>;
  signOut(accessToken: string): Promise<void>;
  /** Sends the verification code again. Answers the same for an unknown address. */
  resendVerification(email: string): Promise<void>;
  /**
   * A session for an address a provider has already confirmed (ADR-0010).
   *
   * The API trusts this only because this server presents the shared key, so the
   * key is configuration here rather than an argument: a call that could choose
   * its own key is a call that could choose none. Without one, this method
   * refuses before it opens a socket.
   *
   * A `conflict` means the address already has a password — the refusal that
   * stops a federated sign-in from landing in somebody else's account — and it
   * is translated into the sentence the person needs rather than the code.
   */
  federate(input: { readonly email: string; readonly provider: string }): Promise<ApiSession>;
}

interface ApiErrorBody {
  readonly code?: unknown;
  readonly message?: unknown;
}

interface ApiSessionBody {
  readonly userId?: unknown;
  readonly accessToken?: unknown;
  readonly refreshToken?: unknown;
  readonly accessExpiresAt?: unknown;
}

const asString = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

/** The session body, or a refusal if any field is missing. */
const toSession = (body: ApiSessionBody): ApiSession => {
  const userId = asString(body.userId);
  const accessToken = asString(body.accessToken);
  const refreshToken = asString(body.refreshToken);
  const expiresAt = asString(body.accessExpiresAt);
  if (userId === null || accessToken === null || refreshToken === null || expiresAt === null) {
    throw new IdentityError(502, "malformed_identity", "the API returned an incomplete session");
  }
  const parsed = Date.parse(expiresAt);
  if (Number.isNaN(parsed)) {
    throw new IdentityError(502, "malformed_identity", "the API returned an unreadable expiry");
  }
  return { userId, accessToken, refreshToken, expiresAt: parsed };
};

export interface ApiIdentityOptions {
  /** Where `apps/api` listens. Loopback by default; never the browser's origin. */
  readonly apiOrigin: string;
  /**
   * The key `apps/api` accepts on `POST /v1/auth/federated` (ADR-0010).
   *
   * Absent means this deployment cannot federate, and `federate` says so instead
   * of calling a route that would answer `unsupported` — the same convention the
   * API uses for its own keys.
   */
  readonly federationKey?: string;
  /** Injected so tests never open a socket. */
  readonly fetch?: typeof globalThis.fetch;
}

/**
 * The client.
 *
 * `apiOrigin` is resolved here rather than passed per call so there is exactly
 * one place that decides which API this server talks to — a per-call override
 * is how a request ends up somewhere nobody configured.
 */
export const createApiIdentity = ({
  apiOrigin,
  federationKey,
  fetch: fetchImpl,
}: ApiIdentityOptions): IdentityPort => {
  const doFetch = fetchImpl ?? globalThis.fetch;
  const base = apiOrigin.replace(/\/+$/, "");

  /** One request, with the API's own error envelope turned into an exception. */
  const call = async (
    path: string,
    init: { readonly method: "GET" | "POST"; readonly body?: unknown; readonly token?: string },
  ): Promise<unknown> => {
    const headers: Record<string, string> = { accept: "application/json" };
    if (init.body !== undefined) headers["content-type"] = "application/json";
    if (init.token !== undefined) headers.authorization = `Bearer ${init.token}`;

    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, {
        method: init.method,
        headers,
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
    } catch {
      // A network failure is not the user's fault and must not read as a bad
      // password. 503 names the thing that is actually wrong.
      throw new IdentityError(
        503,
        "identity_unreachable",
        "the account service could not be reached",
      );
    }

    const text = await response.text();
    const body: unknown = text === "" ? {} : safeJson(text);
    if (response.ok) return body;

    const detail = typeof body === "object" && body !== null ? (body as ApiErrorBody) : {};
    const code = asString(detail.code) ?? "identity_error";
    const message = asString(detail.message) ?? "the account service rejected the request";
    throw new IdentityError(statusFor(code, response.status), code, message);
  };

  return {
    async register({ email, password, displayName }) {
      await call("/v1/auth/register", {
        method: "POST",
        // The API accepts exactly these keys and refuses a body carrying any
        // other, so a name is joined into the one field it has rather than
        // sent as two it would reject.
        body: {
          email,
          password,
          ...(displayName === undefined || displayName === "" ? {} : { displayName }),
        },
      });
    },

    async verifyEmail({ email, code }) {
      try {
        const body = (await call("/v1/auth/email/verify", {
          method: "POST",
          body: { email, code },
        })) as ApiSessionBody;
        return toSession(body);
      } catch (error) {
        throw translate(error, {
          unauthorized: [401, "invalid_code", "That code is not right, or it has expired."],
          invalid_request: [400, "invalid_code", "Enter the six-digit code from the email."],
        });
      }
    },

    async signIn({ email, password }) {
      try {
        const body = (await call("/v1/auth/sign-in", {
          method: "POST",
          body: { email, password },
        })) as ApiSessionBody;
        return toSession(body);
      } catch (error) {
        // One code for an unknown address, a wrong password and an unverified
        // account: the API refuses to distinguish them, so neither does this.
        throw translate(error, {
          unauthorized: [
            401,
            "invalid_credentials",
            "That email and password do not match an account.",
          ],
        });
      }
    },

    async refresh(refreshToken) {
      try {
        const body = (await call("/v1/auth/refresh", {
          method: "POST",
          body: { refreshToken },
        })) as ApiSessionBody;
        return toSession(body);
      } catch (error) {
        // A refused refresh is a sign-out, not a 500: the caller clears the
        // cookies and asks the person to sign in again.
        if (error instanceof IdentityError && error.status === 401) return null;
        throw error;
      }
    },

    async me(accessToken) {
      try {
        const body = (await call("/v1/me", { method: "GET", token: accessToken })) as {
          userId?: unknown;
        };
        return asString(body.userId);
      } catch (error) {
        // A token the API does not accept is not an outage: it is the answer
        // this call exists to find, so it is reported as one.
        if (error instanceof IdentityError && error.status === 401) return null;
        throw error;
      }
    },

    async signOut(accessToken) {
      // The API revokes the device behind the bearer. A refusal here is not the
      // browser's problem: the cookies are cleared either way by the caller.
      await call("/v1/auth/sign-out", { method: "POST", token: accessToken });
    },

    async resendVerification(email) {
      await call("/v1/auth/otp/request", {
        method: "POST",
        body: { email, purpose: "email_verification" },
      });
    },

    async federate({ email, provider }) {
      if (federationKey === undefined) {
        // No key, no federation. The callback route turns this into a redirect
        // that says so, rather than a request `apps/api` would answer 501 to.
        throw new IdentityError(
          503,
          "federation_unavailable",
          "provider sign-in is not configured on this server",
        );
      }
      try {
        const body = (await call("/v1/auth/federated", {
          method: "POST",
          body: { email, provider },
          // The peer's key travels as the bearer: this route has no user token,
          // and a route that read both would have to guess which it was given.
          token: federationKey,
        })) as ApiSessionBody;
        return toSession(body);
      } catch (error) {
        throw translate(error, {
          conflict: [
            409,
            "credential_exists",
            "That address already has a password. Sign in with it instead.",
          ],
          unsupported: [
            503,
            "federation_unavailable",
            "provider sign-in is not configured on this server",
          ],
        });
      }
    },
  };
};

/**
 * Rewrite one refusal into the sentence that call's failure means.
 *
 * The API answers `unauthorized` for a wrong password, a spent code and an
 * expired refresh token alike, and it is right to: distinguishing them would
 * make the route an oracle. The *caller* knows which one it asked for, so the
 * meaning is added here, once per route, rather than guessed at by a page.
 */
const translate = (
  error: unknown,
  overrides: Readonly<Record<string, readonly [number, string, string]>>,
): unknown => {
  if (!(error instanceof IdentityError)) return error;
  const override = overrides[error.code];
  if (override === undefined) return error;
  return new IdentityError(override[0], override[1], override[2]);
};

/**
 * The status to answer with.
 *
 * `unsupported` is the API saying the identity surface is not wired — no HMAC
 * key, no credential store — which is a deployment fault and must not read as
 * "your password is wrong". Everything else keeps the status the API chose,
 * because that mapping is the API's and re-deriving it here would drift.
 */
const statusFor = (code: string, upstream: number): number => {
  if (code === "unsupported") return 503;
  if (upstream >= 500) return 502;
  return upstream;
};

const safeJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
};
