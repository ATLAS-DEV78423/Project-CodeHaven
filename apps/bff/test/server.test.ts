import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { type BffConfig, createBffHandler } from "../src/server.ts";
import { AuthError, type AuthPort, type SupabaseSession } from "../src/supabase.ts";

const SESSION: SupabaseSession = {
  accessToken: "access-1",
  refreshToken: "refresh-1",
  expiresAt: Date.now() + 3_600_000,
  user: { id: "user-1", email: "dev@codehaven.dev" },
};

interface Harness {
  readonly url: string;
  readonly seen: Array<{ readonly url: string; readonly authorization: string | null }>;
  readonly calls: string[];
}

const start = async (
  auth: Partial<AuthPort>,
  apiFetch?: typeof globalThis.fetch,
  staticDir?: string,
): Promise<Harness> => {
  const calls: string[] = [];
  const seen: Array<{ url: string; authorization: string | null }> = [];
  const port: AuthPort = {
    signUp: async () => {
      calls.push("signUp");
      return { status: "verification_required", session: null };
    },
    signIn: async () => {
      calls.push("signIn");
      return SESSION;
    },
    refresh: async () => {
      calls.push("refresh");
      return SESSION;
    },
    signOut: async () => {
      calls.push("signOut");
    },
    verifyEmail: async () => {
      calls.push("verifyEmail");
      return SESSION;
    },
    resendConfirmation: async () => {
      calls.push("resendConfirmation");
    },
    exchangeCode: async () => {
      calls.push("exchangeCode");
      return SESSION;
    },
    ...auth,
  };

  const config: BffConfig = {
    supabaseUrl: "https://identity.invalid",
    supabasePublishableKey: "pk",
    apiOrigin: "http://api.invalid",
    origin: "http://bff.invalid",
    secureCookies: false,
    staticDir: staticDir ?? null,
  };

  const proxy = apiFetch ?? (async () => new Response("{}", { status: 200 }));
  const wrapped: typeof globalThis.fetch = async (input, init) => {
    seen.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization") });
    return proxy(input, init);
  };

  const server: Server = createServer(createBffHandler({ config, auth: port, apiFetch: wrapped }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port: bound } = server.address() as AddressInfo;
  servers.push(server);
  return { url: `http://127.0.0.1:${bound}`, seen, calls };
};

const servers: Server[] = [];
after(() => {
  for (const server of servers) server.close();
});

/** The CSRF cookie is readable by design; the session cookies must not be. */
const cookiesFrom = (response: Response): string[] => response.headers.getSetCookie();

const csrfOf = (setCookies: readonly string[]): string => {
  const line = setCookies.find((cookie) => cookie.startsWith("ch_csrf="));
  assert.ok(line, "expected a csrf cookie");
  return decodeURIComponent(line.slice("ch_csrf=".length, line.indexOf(";")));
};

const signIn = async (url: string): Promise<{ csrf: string; setCookies: string[] }> => {
  const session = await fetch(`${url}/bff/auth/session`);
  const csrf = csrfOf(cookiesFrom(session));
  const response = await fetch(`${url}/bff/auth/sign-in`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-csrf-token": csrf, cookie: `ch_csrf=${csrf}` },
    body: JSON.stringify({ email: "dev@codehaven.dev", password: "correct horse battery" }),
  });
  assert.equal(response.status, 200);
  return { csrf, setCookies: cookiesFrom(response) };
};

describe("the browser never holds a token", () => {
  it("sets both session cookies httpOnly", async () => {
    const { url } = await start({});
    const { setCookies } = await signIn(url);

    const access = setCookies.find((cookie) => cookie.startsWith("ch_at="));
    const refresh = setCookies.find((cookie) => cookie.startsWith("ch_rt="));
    assert.ok(access !== undefined, "expected an access cookie");
    assert.ok(refresh !== undefined, "expected a refresh cookie");
    assert.ok(access.includes("HttpOnly"), "access cookie must be httpOnly");
    assert.ok(refresh.includes("HttpOnly"), "refresh cookie must be httpOnly");
    assert.ok(access.includes("SameSite=Lax"));
  });

  it("returns an identity and no token in the body", async () => {
    const { url } = await start({});
    const session = await fetch(`${url}/bff/auth/session`);
    const csrf = csrfOf(cookiesFrom(session));
    const response = await fetch(`${url}/bff/auth/sign-in`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrf, cookie: `ch_csrf=${csrf}` },
      body: JSON.stringify({ email: "dev@codehaven.dev", password: "correct horse battery" }),
    });
    const body = (await response.json()) as Record<string, unknown>;

    assert.deepEqual(body, { user: { id: "user-1", email: "dev@codehaven.dev" } });
    assert.equal(JSON.stringify(body).includes("access-1"), false);
    assert.equal(JSON.stringify(body).includes("refresh-1"), false);
  });
});

describe("cross-site requests are refused", () => {
  it("rejects a POST with no CSRF header", async () => {
    const { url } = await start({});
    const response = await fetch(`${url}/bff/auth/sign-in`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "dev@codehaven.dev", password: "correct horse battery" }),
    });
    assert.equal(response.status, 403);
    const body = (await response.json()) as { code: string };
    assert.equal(body.code, "csrf_failed");
  });

  it("rejects a header that does not match the cookie", async () => {
    const { url } = await start({});
    const session = await fetch(`${url}/bff/auth/session`);
    const csrf = csrfOf(cookiesFrom(session));
    const response = await fetch(`${url}/bff/auth/sign-out`, {
      method: "POST",
      headers: { "x-csrf-token": "not-the-cookie", cookie: `ch_csrf=${csrf}` },
    });
    assert.equal(response.status, 403);
  });
});

describe("sign-up", () => {
  it("answers 201 verification_required and sets no session when confirmations are on", async () => {
    const { url } = await start({});
    const session = await fetch(`${url}/bff/auth/session`);
    const csrf = csrfOf(cookiesFrom(session));
    const response = await fetch(`${url}/bff/auth/sign-up`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrf, cookie: `ch_csrf=${csrf}` },
      body: JSON.stringify({ email: "new@codehaven.dev", password: "a-long-enough-password" }),
    });

    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { status: "verification_required" });
    assert.equal(cookiesFrom(response).some((cookie) => cookie.startsWith("ch_at=")), false);
  });

  it("refuses a password under eight characters before calling the provider", async () => {
    const harness = await start({});
    const session = await fetch(`${harness.url}/bff/auth/session`);
    const csrf = csrfOf(cookiesFrom(session));
    const response = await fetch(`${harness.url}/bff/auth/sign-up`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrf, cookie: `ch_csrf=${csrf}` },
      body: JSON.stringify({ email: "new@codehaven.dev", password: "short" }),
    });

    assert.equal(response.status, 400);
    assert.equal(harness.calls.includes("signUp"), false);
  });
});

describe("session refresh", () => {
  it("rotates the cookies from the refresh token", async () => {
    const { url } = await start({});
    const response = await fetch(`${url}/bff/auth/session`, { headers: { cookie: "ch_rt=refresh-1" } });

    assert.equal(response.status, 200);
    const body = (await response.json()) as { user: { email: string } };
    assert.equal(body.user.email, "dev@codehaven.dev");
    assert.ok(cookiesFrom(response).some((cookie) => cookie.startsWith("ch_at=")));
  });

  it("treats a rejected refresh as a sign-out, not a retry", async () => {
    const { url } = await start({
      refresh: async () => {
        throw new AuthError(401, "invalid_refresh_token", "token is not valid");
      },
    });
    const response = await fetch(`${url}/bff/auth/session`, { headers: { cookie: "ch_rt=stale" } });

    assert.equal(response.status, 401);
    const cleared = cookiesFrom(response);
    assert.ok(cleared.some((cookie) => cookie.startsWith("ch_at=") && cookie.includes("Max-Age=0")));
  });
});

describe("the proxy", () => {
  it("forwards the path and the Supabase access token to apps/api", async () => {
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/api/me`, { headers: { cookie: "ch_rt=refresh-1" } });

    assert.equal(response.status, 200);
    assert.equal(harness.seen[0]?.url, "http://api.invalid/v1/me");
    assert.equal(harness.seen[0]?.authorization, "Bearer access-1");
  });

  it("relays the upstream status instead of pretending success", async () => {
    const harness = await start(
      {},
      async () => new Response(JSON.stringify({ code: "unauthenticated" }), { status: 401 }),
    );
    const response = await fetch(`${harness.url}/bff/api/me`, { headers: { cookie: "ch_rt=refresh-1" } });
    assert.equal(response.status, 401);
  });

  it("reports a down API as 502, not as a broken BFF", async () => {
    const harness = await start(
      {},
      async () => {
        throw new Error("ECONNREFUSED");
      },
    );
    const response = await fetch(`${harness.url}/bff/api/me`, { headers: { cookie: "ch_rt=refresh-1" } });

    assert.equal(response.status, 502);
    const body = (await response.json()) as { code: string };
    assert.equal(body.code, "api_unreachable");
  });
});

describe("provider failures keep their meaning", () => {
  it("passes a 429 through as 429, because the page has a state for it", async () => {
    const { url } = await start({
      signIn: async () => {
        throw new AuthError(429, "over_request_rate_limit", "too many requests");
      },
    });
    const session = await fetch(`${url}/bff/auth/session`);
    const csrf = csrfOf(cookiesFrom(session));
    const response = await fetch(`${url}/bff/auth/sign-in`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrf, cookie: `ch_csrf=${csrf}` },
      body: JSON.stringify({ email: "dev@codehaven.dev", password: "correct horse battery" }),
    });

    assert.equal(response.status, 429);
    const body = (await response.json()) as { code: string };
    assert.equal(body.code, "over_request_rate_limit");
  });

  it("does not report a bad password as a server error", async () => {
    const { url } = await start({
      signIn: async () => {
        throw new AuthError(401, "invalid_credentials", "Invalid login credentials");
      },
    });
    const session = await fetch(`${url}/bff/auth/session`);
    const csrf = csrfOf(cookiesFrom(session));
    const response = await fetch(`${url}/bff/auth/sign-in`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrf, cookie: `ch_csrf=${csrf}` },
      body: JSON.stringify({ email: "dev@codehaven.dev", password: "wrong" }),
    });

    assert.equal(response.status, 401);
    const body = (await response.json()) as { message: string };
    assert.equal(body.message.includes("wrong"), false, "the reply must not echo the password");
  });
});

describe("the health check", () => {
  it("answers without touching the identity provider", async () => {
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/health`);
    assert.equal(response.status, 200);
    assert.equal(harness.calls.length, 0);
  });
});

describe("confirming an address", () => {
  const withCsrf = async (url: string): Promise<string> => {
    const session = await fetch(`${url}/bff/auth/session`);
    return csrfOf(cookiesFrom(session));
  };

  it("signs the person in when the token confirms the address", async () => {
    const harness = await start({});
    const csrf = await withCsrf(harness.url);
    const response = await fetch(`${harness.url}/bff/auth/verify-email`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrf, cookie: `ch_csrf=${csrf}` },
      body: JSON.stringify({ email: "dev@codehaven.dev", token: "123456" }),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { user: { id: "user-1", email: "dev@codehaven.dev" } });
    assert.ok(cookiesFrom(response).some((cookie) => cookie.startsWith("ch_at=")));
  });

  it("needs both the address and the token", async () => {
    const harness = await start({});
    const csrf = await withCsrf(harness.url);
    const response = await fetch(`${harness.url}/bff/auth/verify-email`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrf, cookie: `ch_csrf=${csrf}` },
      body: JSON.stringify({ token: "123456" }),
    });

    assert.equal(response.status, 400);
    assert.equal(harness.calls.includes("verifyEmail"), false);
  });

  it("resends without leaking whether the address exists", async () => {
    const harness = await start({
      resendConfirmation: async () => {
        // GoTrue answers 200 for an unknown address, on purpose. Anything else
        // would turn this route into an account-existence oracle.
        throw new Error("must not be reached");
      },
    });
    const csrf = await withCsrf(harness.url);
    const response = await fetch(`${harness.url}/bff/auth/resend`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrf, cookie: `ch_csrf=${csrf}` },
      body: JSON.stringify({ email: "nobody@codehaven.dev" }),
    });

    // The fake throws, so the point of this test is that the failure is reported
    // as a server error and not as "that address is unknown".
    assert.equal(response.status, 500);
    const body = (await response.json()) as { code: string };
    assert.equal(body.code, "internal_error");
  });
});

describe("signing in with GitHub", () => {
  it("sends the person to the provider with a PKCE challenge, and keeps the verifier", async () => {
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/auth/oauth/start?provider=github`, { redirect: "manual" });

    assert.equal(response.status, 302);
    const location = new URL(response.headers.get("location") ?? "");
    assert.equal(location.origin, "https://identity.invalid");
    assert.equal(location.pathname, "/auth/v1/authorize");
    assert.equal(location.searchParams.get("provider"), "github");
    assert.equal(location.searchParams.get("code_challenge_method"), "s256");
    assert.equal(location.searchParams.get("redirect_to"), "http://bff.invalid/bff/auth/oauth/callback");
    assert.equal((location.searchParams.get("code_challenge") ?? "").length > 20, true);

    const pkce = cookiesFrom(response).find((cookie) => cookie.startsWith("ch_pkce="));
    assert.ok(pkce !== undefined, "expected a pkce cookie");
    // The page must not be able to read the verifier, or PKCE proves nothing.
    assert.ok(pkce.includes("HttpOnly"), "the pkce cookie must be httpOnly");
    assert.equal(pkce.includes("Max-Age=600"), true);
  });

  it("refuses a provider it does not offer, before any redirect", async () => {
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/auth/oauth/start?provider=google`, {
      redirect: "manual",
    });

    assert.equal(response.status, 400);
    assert.equal(response.headers.get("location"), null);
  });

  it("exchanges the code and lands on the resolver with a session", async () => {
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/auth/oauth/callback?code=auth-code-1`, {
      headers: { cookie: "ch_pkce=verifier-1" },
      redirect: "manual",
    });

    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/");
    assert.equal(harness.calls.includes("exchangeCode"), true);
    const setCookies = cookiesFrom(response);
    assert.ok(setCookies.some((cookie) => cookie.startsWith("ch_at=")));
    // Cleared on the way out: one code, one verifier.
    assert.ok(setCookies.some((cookie) => cookie.startsWith("ch_pkce=") && cookie.includes("Max-Age=0")));
  });

  it("refuses a callback with no verifier, rather than trusting the code", async () => {
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/auth/oauth/callback?code=auth-code-1`, {
      redirect: "manual",
    });

    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/sign-in?error=oauth_incomplete");
    assert.equal(harness.calls.includes("exchangeCode"), false);
  });

  it("says the sign-in was cancelled instead of showing an error page", async () => {
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/auth/oauth/callback?error=access_denied`, {
      headers: { cookie: "ch_pkce=verifier-1" },
      redirect: "manual",
    });

    assert.equal(response.headers.get("location"), "/sign-in?error=oauth_denied");
    assert.equal(harness.calls.includes("exchangeCode"), false);
  });

  it("hands a provider rejection back to the page as a reason, not a stack", async () => {
    const harness = await start({
      exchangeCode: async () => {
        throw new AuthError(400, "provider_not_enabled", "Unsupported provider: provider is not enabled");
      },
    });
    const response = await fetch(`${harness.url}/bff/auth/oauth/callback?code=bad`, {
      headers: { cookie: "ch_pkce=verifier-1" },
      redirect: "manual",
    });

    assert.equal(response.headers.get("location"), "/sign-in?error=provider_not_enabled");
    assert.ok(cookiesFrom(response).some((cookie) => cookie.startsWith("ch_pkce=")));
  });
});

describe("serving the app", () => {
  it("falls back to index.html so a deep path survives a reload", async () => {
    const root = await mkdtemp(join(tmpdir(), "codehaven-bff-"));
    await writeFile(join(root, "index.html"), "<!doctype html><title>app</title>");
    await mkdir(join(root, "assets"), { recursive: true });
    await writeFile(join(root, "assets", "app-abc12345.js"), "console.log(1)");

    const harness = await start({}, undefined, root);
    const page = await fetch(`${harness.url}/settings/members`);

    assert.equal(page.status, 200);
    assert.equal((await page.text()).includes("<title>app</title>"), true);
    assert.equal(page.headers.get("cache-control"), "no-cache");
  });

  it("serves a hashed asset as immutable and a missing one as 404", async () => {
    const root = await mkdtemp(join(tmpdir(), "codehaven-bff-"));
    await writeFile(join(root, "index.html"), "<!doctype html>");
    await mkdir(join(root, "assets"), { recursive: true });
    await writeFile(join(root, "assets", "app-abc12345.js"), "console.log(1)");

    const harness = await start({}, undefined, root);
    const asset = await fetch(`${harness.url}/assets/app-abc12345.js`);
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get("content-type"), "text/javascript; charset=utf-8");
    assert.equal(asset.headers.get("cache-control")?.includes("immutable"), true);

    // A missing asset answered with HTML would look like a working page with no CSS.
    const missing = await fetch(`${harness.url}/assets/gone-zzzz9999.js`);
    assert.equal(missing.status, 404);
  });

  it("refuses to climb out of the static root", async () => {
    const root = await mkdtemp(join(tmpdir(), "codehaven-bff-"));
    await writeFile(join(root, "index.html"), "<!doctype html>");

    const harness = await start({}, undefined, root);
    const response = await fetch(`${harness.url}/..%2f..%2fpackage.json`);

    assert.equal(response.status, 404);
  });
});

before(() => {
  // Keeps the server list bounded if a describe block throws early.
  servers.length = 0;
});
