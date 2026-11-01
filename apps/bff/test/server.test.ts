import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createBffHandler, type BffConfig } from "../src/server.ts";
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

const start = async (auth: Partial<AuthPort>, apiFetch?: typeof globalThis.fetch): Promise<Harness> => {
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
    ...auth,
  };

  const config: BffConfig = {
    supabaseUrl: "https://identity.invalid",
    supabasePublishableKey: "pk",
    apiOrigin: "http://api.invalid",
    secureCookies: false,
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
    assert.ok(access?.includes("HttpOnly"), "access cookie must be httpOnly");
    assert.ok(refresh?.includes("HttpOnly"), "refresh cookie must be httpOnly");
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

before(() => {
  // Keeps the server list bounded if a describe block throws early.
  servers.length = 0;
});
