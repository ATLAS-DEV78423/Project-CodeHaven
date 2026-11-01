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
import { serveStatic } from "./static.ts";
import { AuthError, type AuthPort, authorizeUrl, isOAuthProvider, type SessionUser, type SupabaseSession } from "./supabase.ts";

export interface BffConfig {
  readonly supabaseUrl: string;
  readonly supabasePublishableKey: string;
  readonly apiOrigin: string;
  /** This server's own origin, as the browser sees it. Builds the OAuth `redirect_to`. */
  readonly origin: string;
  readonly secureCookies: boolean;
  /** The built SPA. `null` in tests, where there is no bundle to serve. */
  readonly staticDir: string | null;
}

export interface BffDeps {
  readonly config: BffConfig;
  readonly auth: AuthPort;
  /** Injected so the proxy can be tested without a running `apps/api`. */
  readonly apiFetch?: typeof globalThis.fetch;
}

const ACCESS_MAX_AGE = 60 * 60;
const REFRESH_MAX_AGE = 60 * 60 * 24 * 30;
/** Long enough for a sign-in on a phone, short enough that a leaked cookie ages out. */
const PKCE_MAX_AGE = 60 * 10;
const PASSWORD_MIN = 8;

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

const sessionCookies = (session: SupabaseSession, secure: boolean): string[] => {
  const names = cookieNames(secure);
  return [
    serializeCookie(names.access, session.accessToken, { maxAge: ACCESS_MAX_AGE, httpOnly: true, secure }),
    serializeCookie(names.refresh, session.refreshToken, { maxAge: REFRESH_MAX_AGE, httpOnly: true, secure }),
  ];
};

const clearCookies = (secure: boolean): string[] => {
  const names = cookieNames(secure);
  return [clearedCookie(names.access, secure, true), clearedCookie(names.refresh, secure, true)];
};

const publicUser = (user: SessionUser): { readonly id: string; readonly email: string } => ({
  id: user.id,
  email: user.email,
});

/**
 * The browser-facing edge. Two jobs, and nothing else:
 *
 * 1. Hold the Supabase session in httpOnly cookies, so no token is ever reachable
 *    from the page. The browser sees an identity, never a credential.
 * 2. Be the same origin as the app, which is what makes `apps/api` reachable at all:
 *    `apps/api` sends no CORS headers, so a cross-origin browser call cannot work.
 */
export const createBffHandler = ({ config, auth, apiFetch }: BffDeps) => {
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
   * A refresh that fails is a sign-out, not a retry: refresh tokens are single-use
   * with reuse detection, so a rejected one means the session is gone.
   */
  const currentSession = async (
    request: IncomingMessage,
  ): Promise<{ readonly session: SupabaseSession | null; readonly rotated: string[] }> => {
    const cookies = parseCookies(request.headers.cookie);
    const refreshToken = cookies[names.refresh];
    if (refreshToken === undefined) return { session: null, rotated: [] };

    try {
      const session = await auth.refresh(refreshToken);
      return { session, rotated: sessionCookies(session, config.secureCookies) };
    } catch {
      return { session: null, rotated: clearCookies(config.secureCookies) };
    }
  };

  const proxy = async (request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> => {
    const session = await currentSession(request);
    const rest = url.pathname.replace(/^\/bff\/api/, "/v1");
    const target = new URL(`${rest}${url.search}`, config.apiOrigin);

    const headers: Record<string, string> = { accept: "application/json" };
    const contentType = request.headers["content-type"];
    if (typeof contentType === "string") headers["content-type"] = contentType;
    // The Supabase access token is what the identity bridge will verify. Until that
    // route exists `apps/api` answers 401, which is the honest answer.
    if (session.session !== null) headers.authorization = `Bearer ${session.session.accessToken}`;

    const method = request.method ?? "GET";
    const hasBody = method !== "GET" && method !== "HEAD";
    const body = hasBody ? await readRawBody(request) : undefined;

    const upstream = await doFetch(target, { method, headers, ...(body === undefined ? {} : { body }) }).catch(
      // `apps/api` being down is not a bug in this server, and a 500 would say it
      // was. 502 names the thing that actually failed.
      () => null,
    );
    if (upstream === null) {
      sendJson(response, 502, {
        code: "api_unreachable",
        message: "the API could not be reached",
      });
      return;
    }
    const text = await upstream.text();
    response.writeHead(upstream.status, {
      "content-type": upstream.headers.get("content-type") ?? "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...(session.rotated.length > 0 ? { "set-cookie": session.rotated } : {}),
    });
    response.end(text);
  };

  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    const route = `${request.method ?? "GET"} ${url.pathname}`;

    try {
      if (route.startsWith("GET /bff/api/") || route.startsWith("POST /bff/api/") || route.startsWith("PATCH /bff/api/") || route.startsWith("DELETE /bff/api/") || route.startsWith("PUT /bff/api/")) {
        await proxy(request, response, url);
        return;
      }

      switch (route) {
        case "GET /bff/health":
          sendJson(response, 200, { ok: true });
          return;

        case "GET /bff/auth/session": {
          const { session, rotated } = await currentSession(request);
          const cookies = [...rotated, ...csrfCookieIfMissing(request)];
          if (session === null) {
            sendJson(response, 401, { code: "no_session" }, cookies);
            return;
          }
          sendJson(response, 200, { user: publicUser(session.user), expiresAt: session.expiresAt }, cookies);
          return;
        }

        case "POST /bff/auth/sign-up": {
          assertCsrf(request);
          const body = await readJsonBody(request);
          const email = requireString(body, "email");
          const password = requireString(body, "password");
          if (password.length < PASSWORD_MIN) {
            throw new BadRequest("weak_password", `password must be at least ${PASSWORD_MIN} characters`);
          }
          const firstName = optionalString(body, "firstName");
          const lastName = optionalString(body, "lastName");

          const result = await auth.signUp({
            email,
            password,
            ...(firstName === undefined ? {} : { firstName }),
            ...(lastName === undefined ? {} : { lastName }),
          });
          if (result.session === null) {
            // Confirmations are on: this is "check your inbox", not a failure.
            sendJson(response, 201, { status: result.status });
            return;
          }
          sendJson(
            response,
            201,
            { status: result.status, user: publicUser(result.session.user) },
            sessionCookies(result.session, config.secureCookies),
          );
          return;
        }

        case "POST /bff/auth/sign-in": {
          assertCsrf(request);
          const body = await readJsonBody(request);
          const session = await auth.signIn(requireString(body, "email"), requireString(body, "password"));
          sendJson(
            response,
            200,
            { user: publicUser(session.user) },
            sessionCookies(session, config.secureCookies),
          );
          return;
        }

        case "POST /bff/auth/sign-out": {
          assertCsrf(request);
          const cookies = parseCookies(request.headers.cookie);
          const accessToken = cookies[names.access];
          if (accessToken !== undefined) {
            // Best effort: a provider failure must not keep the browser signed in.
            await auth.signOut(accessToken).catch(() => undefined);
          }
          sendJson(response, 200, { signedOut: true }, clearCookies(config.secureCookies));
          return;
        }

        case "GET /bff/auth/oauth/start": {
          const provider = url.searchParams.get("provider") ?? "";
          if (!isOAuthProvider(provider)) {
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
              supabaseUrl: config.supabaseUrl,
              provider,
              redirectTo: `${config.origin}/bff/auth/oauth/callback`,
              codeChallenge: challenge,
            }),
            [
              serializeCookie(names.pkce, verifier, {
                maxAge: PKCE_MAX_AGE,
                httpOnly: true,
                secure: config.secureCookies,
              }),
            ],
          );
          return;
        }

        case "GET /bff/auth/oauth/callback": {
          const code = url.searchParams.get("code");
          const denied = url.searchParams.get("error") ?? url.searchParams.get("error_description");
          const verifier = parseCookies(request.headers.cookie)[names.pkce];
          // One round trip, one verifier: it is cleared on every path out, including
          // the failures, so a replayed callback cannot reuse it.
          const clearPkce = clearedCookie(names.pkce, config.secureCookies, true);

          if (denied !== null) {
            sendRedirect(response, "/sign-in?error=oauth_denied", [clearPkce]);
            return;
          }
          if (code === null || verifier === undefined) {
            // No verifier means the callback arrived in a different browser, or the
            // cookie expired. Either way there is nothing to prove, so it is refused.
            sendRedirect(response, "/sign-in?error=oauth_incomplete", [clearPkce]);
            return;
          }

          try {
            const session = await auth.exchangeCode(code, verifier);
            sendRedirect(response, "/", [...sessionCookies(session, config.secureCookies), clearPkce]);
          } catch (error) {
            const code = error instanceof AuthError ? error.code : "oauth_failed";
            sendRedirect(response, `/sign-in?error=${encodeURIComponent(code)}`, [clearPkce]);
          }
          return;
        }

        case "POST /bff/auth/verify-email": {
          assertCsrf(request);
          const body = await readJsonBody(request);
          const email = requireString(body, "email");
          const token = requireString(body, "token");
          const session = await auth.verifyEmail(email, token);
          // Confirming is signing in: the token proves the address, so there is no
          // reason to make the person type the password they just chose again.
          sendJson(
            response,
            200,
            { user: publicUser(session.user) },
            sessionCookies(session, config.secureCookies),
          );
          return;
        }

        case "POST /bff/auth/resend": {
          assertCsrf(request);
          const body = await readJsonBody(request);
          // GoTrue rate-limits this per address and answers 429; the status is
          // passed through rather than flattened, because the page has a state for it.
          await auth.resendConfirmation(requireString(body, "email"));
          sendJson(response, 202, { sent: true });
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
      if (error instanceof AuthError) {
        // The message is the provider's, not ours: it never contains the password.
        sendJson(response, error.status, { code: error.code, message: error.message });
        return;
      }
      sendJson(response, 500, { code: "internal_error", message: "the server could not complete the request" });
    }
  };
};

const readRawBody = async (request: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
  return Buffer.concat(chunks).toString("utf8");
};
