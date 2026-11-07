import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  BadRequest,
  clearedCookie,
  cookieNames,
  csrfMatches,
  optionalString,
  parseCookies,
  readJsonBody,
  requireString,
  sendJson,
  serializeCookie,
} from "./http.ts";
import { type ApiSession, IdentityError, type IdentityPort } from "./identity.ts";
import { serveStatic } from "./static.ts";
import { AuthError, authorizeUrl, isOAuthProvider, type OAuthPort } from "./supabase.ts";

export interface BffConfig {
  readonly apiOrigin: string;
  /** This server's own origin, as the browser sees it. Builds the OAuth `redirect_to`. */
  readonly origin: string;
  readonly secureCookies: boolean;
  /** The built SPA. `null` in tests, where there is no bundle to serve. */
  readonly staticDir: string | null;
}

/**
 * The provider hand-off, when the deployment has one.
 *
 * Supabase is here for exactly one capability: it holds GitHub's client secret
 * and speaks GitHub's protocol, so it is the only party that can finish the
 * handshake and name the address GitHub confirmed. It is not an account store —
 * the account is a row in `apps/api` — and the Supabase session it mints is
 * discarded on the spot.
 */
export interface ProviderDeps {
  readonly supabaseUrl: string;
  readonly supabasePublishableKey: string;
  readonly auth: OAuthPort;
}

export interface BffDeps {
  readonly config: BffConfig;
  readonly identity: IdentityPort;
  /**
   * Absent is a supported state, not a broken one: the start route then answers a
   * redirect that says provider sign-in is not configured, rather than a route
   * that half-exists and a button that cannot complete.
   */
  readonly provider?: ProviderDeps;
  /** Injected so the proxy can be tested without a running `apps/api`. */
  readonly apiFetch?: typeof globalThis.fetch;
}

/**
 * The refresh cookie outlives every access token: it is the long half of the
 * pair and the only thing that survives a closed tab.
 */
const REFRESH_MAX_AGE = 60 * 60 * 24 * 30;

/**
 * `apps/api` mints access tokens with a fifteen-minute life. The cookie is set
 * to exactly that, so "the cookie is still here" and "the token is still good"
 * are the same statement — which is what lets the proxy skip a refresh on every
 * single request. A token that expires in the gap is a 401 the page retries.
 */
const ACCESS_MAX_AGE_FLOOR = 30;

/** `apps/api` refuses anything shorter, and a shorter one here would be a lie. */
const PASSWORD_MIN = 12;

/**
 * Long enough for a sign-in on a phone, short enough that a leaked cookie ages
 * out. The verifier is one round trip's worth of state and nothing else.
 */
const PKCE_MAX_AGE = 60 * 10;

/** A 302 that may also set or clear cookies. `sendJson` cannot carry a redirect. */
const sendRedirect = (
  response: ServerResponse,
  location: string,
  cookies: readonly string[] = [],
): void => {
  response.writeHead(302, {
    location,
    "cache-control": "no-store",
    ...(cookies.length > 0 ? { "set-cookie": [...cookies] } : {}),
  });
  response.end();
};

/**
 * The PKCE cookie carries the provider as well as the verifier.
 *
 * The callback has to name the provider to `apps/api`, and the only thing it
 * receives is a code — the provider is not in the URL and must not be, because a
 * query parameter the callback trusted would be a provider the caller chose.
 * Writing it beside the verifier puts both facts in the one cookie this server
 * set, and the closed set is checked again on the way back. Base64url has no
 * `.`, so the split is unambiguous.
 */
const pkceCookieValue = (provider: string, verifier: string): string => `${provider}.${verifier}`;

const parsePkceCookie = (
  value: string | undefined,
): { readonly provider: string; readonly verifier: string } | null => {
  if (value === undefined) return null;
  const index = value.indexOf(".");
  if (index <= 0) return null;
  const provider = value.slice(0, index);
  const verifier = value.slice(index + 1);
  if (!isOAuthProvider(provider) || verifier === "") return null;
  return { provider, verifier };
};

const sessionCookies = (session: ApiSession, secure: boolean): string[] => {
  const names = cookieNames(secure);
  const maxAge = Math.max(
    ACCESS_MAX_AGE_FLOOR,
    Math.floor((session.expiresAt - Date.now()) / 1000),
  );
  return [
    serializeCookie(names.access, session.accessToken, { maxAge, httpOnly: true, secure }),
    serializeCookie(names.refresh, session.refreshToken, {
      maxAge: REFRESH_MAX_AGE,
      httpOnly: true,
      secure,
    }),
  ];
};

const clearCookies = (secure: boolean): string[] => {
  const names = cookieNames(secure);
  return [clearedCookie(names.access, secure, true), clearedCookie(names.refresh, secure, true)];
};

/**
 * What the page is allowed to know about the session.
 *
 * An id and nothing else. The address is not in the session body `apps/api`
 * returns, and inventing one here — a cookie the BFF writes, a copy of what the
 * form typed — would be a second place the identity is stored and a second place
 * it can be wrong. A page that needs the address asks the page that collected it.
 */
const publicUser = (session: ApiSession): { readonly id: string } => ({ id: session.userId });

/**
 * The browser-facing edge. Two jobs, and nothing else:
 *
 * 1. Hold the `apps/api` session in httpOnly cookies, so no token is ever
 *    reachable from the page. The browser sees an identity, never a credential.
 * 2. Be the same origin as the app, which is what makes `apps/api` reachable at
 *    all: `apps/api` sends no CORS headers, so a cross-origin browser call
 *    cannot work.
 *
 * It is a client of `apps/api`'s own auth routes — the same routes any other
 * client would use — and it adds no rule of its own beyond the two the browser
 * forces: a CSRF check on every state change, and a cookie it alone can read.
 *
 * The third job is the provider hand-off, and it is a bridge rather than a
 * second identity: Supabase finishes the OAuth exchange and names the address
 * GitHub confirmed, and this server turns that address into an `apps/api`
 * session on a keyed assertion (ADR-0010). The Supabase session is dropped.
 */
export const createBffHandler = ({ config, identity, provider, apiFetch }: BffDeps) => {
  const names = cookieNames(config.secureCookies);
  const doFetch = apiFetch ?? globalThis.fetch;

  /** Re-issue the CSRF cookie when missing; the SPA reads it and echoes it in a header. */
  const csrfCookieIfMissing = (request: IncomingMessage): string[] => {
    const existing = parseCookies(request.headers.cookie)[names.csrf];
    if (existing !== undefined) return [];
    return [
      serializeCookie(names.csrf, randomBytes(24).toString("base64url"), {
        maxAge: REFRESH_MAX_AGE,
        httpOnly: false,
        secure: config.secureCookies,
      }),
    ];
  };

  const assertCsrf = (request: IncomingMessage): void => {
    const cookies = parseCookies(request.headers.cookie);
    const header = request.headers["x-csrf-token"];
    const headerValue = Array.isArray(header) ? header[0] : header;
    if (!csrfMatches(headerValue, cookies[names.csrf])) {
      throw new BadRequest("csrf_failed", "the request is missing a valid CSRF token", 403);
    }
  };

  /**
   * A resolved session, and any cookie that must travel back with the answer.
   *
   * `session: null` with a non-empty `rotated` is a refusal — the API said the
   * refresh token is dead — which the caller answers as a sign-out and the
   * browser sees as cleared cookies. `session: null` with nothing to set is
   * "there was never a session here".
   */
  type Resolved = {
    readonly session: ApiSession | null;
    readonly rotated: readonly string[];
  };

  /**
   * Spend the long half of the pair for a new one.
   *
   * A refusal is a sign-out: `apps/api`'s refresh tokens are single use with
   * reuse detection, so one that comes back rejected is not a token to retry,
   * it is a session that is gone. A network failure is neither, and throws —
   * the caller must not clear a person's cookies because a socket timed out.
   */
  const refreshFromCookie = async (refreshToken: string | undefined): Promise<Resolved> => {
    if (refreshToken === undefined) return { session: null, rotated: [] };
    const session = await identity.refresh(refreshToken);
    if (session === null) return { session: null, rotated: clearCookies(config.secureCookies) };
    return { session, rotated: sessionCookies(session, config.secureCookies) };
  };

  /**
   * Who these cookies belong to, resolving at most one refresh.
   *
   * The access cookie is tried first and *validated* rather than trusted: a
   * token whose lifetime is up looks exactly like a good one from the cookie
   * jar, and the only authority on the difference is the API.
   */
  const resolveUser = async (
    request: IncomingMessage,
  ): Promise<{ readonly userId: string | null; readonly rotated: readonly string[] }> => {
    const cookies = parseCookies(request.headers.cookie);
    const accessToken = cookies[names.access];
    if (accessToken !== undefined) {
      const userId = await identity.me(accessToken);
      if (userId !== null) return { userId, rotated: [] };
    }
    const refreshed = await refreshFromCookie(cookies[names.refresh]);
    return { userId: refreshed.session?.userId ?? null, rotated: refreshed.rotated };
  };

  const proxy = async (
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
  ): Promise<void> => {
    const rest = url.pathname.replace(/^\/bff\/api/, "/v1");
    const target = new URL(`${rest}${url.search}`, config.apiOrigin);

    const method = request.method ?? "GET";
    // A write through the proxy is a write on the API's side, so it carries the
    // same double submit the auth routes require. `SameSite=Lax` on the session
    // cookies already keeps a cross-site form from arriving with them, but that
    // is one rule for the front door and a different one for the back: a page
    // that could write here without the token would be the only mutating path
    // in this server without it.
    if (method !== "GET" && method !== "HEAD") assertCsrf(request);

    const headers: Record<string, string> = { accept: "application/json" };
    const contentType = request.headers["content-type"];
    if (typeof contentType === "string") headers["content-type"] = contentType;

    const hasBody = method !== "GET" && method !== "HEAD";
    const body = hasBody ? await readRawBody(request) : undefined;

    const cookies = parseCookies(request.headers.cookie);
    let accessToken = cookies[names.access];
    let rotated: readonly string[] = [];
    if (accessToken === undefined) {
      const refreshed = await refreshFromCookie(cookies[names.refresh]);
      accessToken = refreshed.session?.accessToken;
      rotated = refreshed.rotated;
    }

    const send = async (token: string | undefined): Promise<Response | null> =>
      doFetch(target, {
        method,
        headers: token === undefined ? headers : { ...headers, authorization: `Bearer ${token}` },
        ...(body === undefined ? {} : { body }),
      }).catch(
        // `apps/api` being down is not a bug in this server, and a 500 would say
        // it was. 502 names the thing that actually failed.
        () => null,
      );

    let upstream = await send(accessToken);

    // The access cookie outlived its token. One forced refresh, then one retry —
    // a 401 means the request was refused before it did anything, so replaying
    // it cannot write twice.
    if (upstream !== null && upstream.status === 401 && accessToken !== undefined) {
      const refreshed = await refreshFromCookie(cookies[names.refresh]);
      if (refreshed.session !== null) {
        accessToken = refreshed.session.accessToken;
        rotated = refreshed.rotated;
        upstream = await send(accessToken);
      } else if (refreshed.rotated.length > 0) {
        rotated = refreshed.rotated;
      }
    }

    if (upstream === null) {
      sendJson(
        response,
        502,
        { code: "api_unreachable", message: "the API could not be reached" },
        rotated,
      );
      return;
    }
    const text = await upstream.text();
    response.writeHead(upstream.status, {
      "content-type": upstream.headers.get("content-type") ?? "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...(rotated.length > 0 ? { "set-cookie": [...rotated] } : {}),
    });
    response.end(text);
  };

  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    const route = `${request.method ?? "GET"} ${url.pathname}`;

    try {
      if (
        route.startsWith("GET /bff/api/") ||
        route.startsWith("POST /bff/api/") ||
        route.startsWith("PATCH /bff/api/") ||
        route.startsWith("DELETE /bff/api/") ||
        route.startsWith("PUT /bff/api/")
      ) {
        await proxy(request, response, url);
        return;
      }

      switch (route) {
        case "GET /bff/health":
          sendJson(response, 200, { ok: true });
          return;

        case "GET /bff/auth/session": {
          // The CSRF cookie is issued before the session is resolved, so an
          // outage does not also leave the page unable to *try* signing in.
          const csrf = csrfCookieIfMissing(request);
          let resolved: Awaited<ReturnType<typeof resolveUser>>;
          try {
            resolved = await resolveUser(request);
          } catch (error) {
            if (error instanceof IdentityError) {
              // The API is unreachable. The cookies are left alone — an outage
              // is not a sign-out — and the page is told what actually failed.
              sendJson(response, error.status, { code: error.code, message: error.message }, csrf);
              return;
            }
            throw error;
          }
          const cookies = [...resolved.rotated, ...csrf];
          if (resolved.userId === null) {
            sendJson(response, 401, { code: "no_session" }, cookies);
            return;
          }
          sendJson(response, 200, { user: { id: resolved.userId } }, cookies);
          return;
        }

        case "POST /bff/auth/sign-up": {
          assertCsrf(request);
          const body = await readJsonBody(request);
          const email = requireString(body, "email");
          const password = requireString(body, "password");
          // The API enforces a longer minimum and a list of trivially weak
          // values. Only the length is mirrored here, because it is the half
          // this server can state without copying a rule it does not own; the
          // rest comes back as a refusal and is reported as one.
          if (password.length < PASSWORD_MIN) {
            throw new BadRequest(
              "weak_password",
              `Use at least ${PASSWORD_MIN} characters for your password.`,
              422,
            );
          }
          const firstName = optionalString(body, "firstName");
          const lastName = optionalString(body, "lastName");
          // `apps/api` stores one name and refuses a body carrying any key it
          // does not know, so the two halves of a name are joined here rather
          // than sent as two fields it would reject.
          const displayName = [firstName, lastName].filter((part) => part !== undefined).join(" ");

          await identity.register({
            email,
            password,
            ...(displayName === "" ? {} : { displayName }),
          });
          // No session, ever: the API creates the account unverified and mails a
          // code, and it answers the same whether or not the address was taken.
          // So this is "check your inbox" for both, which is also the only
          // answer that does not turn the form into an account-existence oracle.
          sendJson(response, 201, { status: "verification_required" });
          return;
        }

        case "POST /bff/auth/sign-in": {
          assertCsrf(request);
          const body = await readJsonBody(request);
          const session = await identity.signIn({
            email: requireString(body, "email"),
            password: requireString(body, "password"),
          });
          sendJson(
            response,
            200,
            { user: publicUser(session) },
            sessionCookies(session, config.secureCookies),
          );
          return;
        }

        case "POST /bff/auth/sign-out": {
          assertCsrf(request);
          const cookies = parseCookies(request.headers.cookie);
          const accessToken = cookies[names.access];
          if (accessToken !== undefined) {
            // Best effort: the API revokes the device, but a refusal there must
            // not keep the browser signed in. The cookies are cleared either
            // way, which is the half this server actually owns.
            await identity.signOut(accessToken).catch(() => undefined);
          }
          sendJson(response, 200, { signedOut: true }, clearCookies(config.secureCookies));
          return;
        }

        case "POST /bff/auth/verify-email": {
          assertCsrf(request);
          const body = await readJsonBody(request);
          const session = await identity.verifyEmail({
            email: requireString(body, "email"),
            code: requireString(body, "code"),
          });
          // Confirming is signing in: the code proved the address, so there is no
          // reason to make the person type the password they just chose again.
          sendJson(
            response,
            200,
            { user: publicUser(session) },
            sessionCookies(session, config.secureCookies),
          );
          return;
        }

        case "POST /bff/auth/resend": {
          assertCsrf(request);
          const body = await readJsonBody(request);
          // The API rate-limits this per address and answers 429; the status is
          // passed through rather than flattened, because the page has a state
          // for it. It answers the same for an unknown address, which is why
          // this route cannot be used to find out who has an account.
          await identity.resendVerification(requireString(body, "email"));
          sendJson(response, 202, { sent: true });
          return;
        }

        case "GET /bff/auth/oauth/start": {
          if (provider === undefined) {
            // A redirect, not a JSON error: this route is reached by clicking a
            // link, and a page with a sentence beats a page with a body.
            sendRedirect(response, "/sign-in?error=oauth_unavailable");
            return;
          }
          const requested = url.searchParams.get("provider") ?? "";
          if (!isOAuthProvider(requested)) {
            // 400 rather than a redirect: an unlisted provider is a client
            // asking for something this server does not offer, and it must not
            // become a `provider=` parameter handed to a third party.
            sendJson(response, 400, {
              code: "unknown_provider",
              message: "that sign-in provider is not offered",
            });
            return;
          }

          // The verifier is generated here and never leaves this server; only its
          // SHA-256 goes to the provider. The callback proves it holds the original.
          const verifier = randomBytes(32).toString("base64url");
          const challenge = createHash("sha256").update(verifier).digest("base64url");

          sendRedirect(
            response,
            authorizeUrl({
              supabaseUrl: provider.supabaseUrl,
              provider: requested,
              redirectTo: `${config.origin}/bff/auth/oauth/callback`,
              codeChallenge: challenge,
            }),
            [
              serializeCookie(names.pkce, pkceCookieValue(requested, verifier), {
                maxAge: PKCE_MAX_AGE,
                httpOnly: true,
                secure: config.secureCookies,
              }),
            ],
          );
          return;
        }

        case "GET /bff/auth/oauth/callback": {
          // One round trip, one verifier: it is cleared on every path out,
          // including the failures, so a replayed callback has nothing to reuse.
          const clearPkce = clearedCookie(names.pkce, config.secureCookies, true);
          if (provider === undefined) {
            sendRedirect(response, "/sign-in?error=oauth_unavailable", [clearPkce]);
            return;
          }
          const denied = url.searchParams.get("error") ?? url.searchParams.get("error_description");
          if (denied !== null) {
            sendRedirect(response, "/sign-in?error=oauth_denied", [clearPkce]);
            return;
          }
          const code = url.searchParams.get("code");
          const pending = parsePkceCookie(parseCookies(request.headers.cookie)[names.pkce]);
          if (code === null || pending === null) {
            // No verifier means the callback arrived in a different browser, or
            // the cookie expired. Either way there is nothing to prove.
            sendRedirect(response, "/sign-in?error=oauth_incomplete", [clearPkce]);
            return;
          }

          try {
            // Two steps, and the order is the design: the provider names the
            // address, and only then does the API mint a session for it. The
            // Supabase session this exchange also returns is dropped — the
            // browser never sees it and `apps/api` would not accept it.
            const confirmed = await provider.auth.exchangeCode(code, pending.verifier);
            const session = await identity.federate({
              email: confirmed.email,
              provider: pending.provider,
            });
            // `/` is the resolver: it is the only place that decides between a
            // workspace, no membership, and signed out — the same destination a
            // password sign-in uses, so the rule lives in one file.
            sendRedirect(response, "/", [
              ...sessionCookies(session, config.secureCookies),
              clearPkce,
            ]);
          } catch (error) {
            // A `conflict` here is the account-takeover guard doing its job: the
            // address already has a password. The page says so, because the
            // person needs to know which door to use.
            const failureCode =
              error instanceof AuthError || error instanceof IdentityError
                ? error.code
                : "oauth_failed";
            sendRedirect(response, `/sign-in?error=${encodeURIComponent(failureCode)}`, [
              clearPkce,
            ]);
          }
          return;
        }

        default: {
          // Everything that is not `/bff/*` belongs to the app. History routing
          // means `/settings/members` is a real path with no file behind it.
          if (config.staticDir !== null && !url.pathname.startsWith("/bff/")) {
            const served = await serveStatic(
              config.staticDir,
              url.pathname,
              request.method ?? "GET",
              response,
            );
            if (served) return;
          }
          sendJson(response, 404, { code: "not_found" });
        }
      }
    } catch (error) {
      if (error instanceof BadRequest) {
        sendJson(response, error.status, { code: error.code, message: error.message });
        return;
      }
      if (error instanceof IdentityError) {
        // The code and message are this server's, written per route so a refusal
        // reads as the thing the person was doing. Neither ever carries a
        // password, a code or a token.
        sendJson(response, error.status, { code: error.code, message: error.message });
        return;
      }
      sendJson(response, 500, {
        code: "internal_error",
        message: "the server could not complete the request",
      });
    }
  };
};

const readRawBody = async (request: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request)
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
  return Buffer.concat(chunks).toString("utf8");
};
