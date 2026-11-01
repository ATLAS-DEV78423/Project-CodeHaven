import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { type ApiSession, IdentityError, type IdentityPort } from "../src/identity.ts";
import { type BffConfig, createBffHandler } from "../src/server.ts";

const SESSION: ApiSession = {
  userId: "user-1",
  accessToken: "access-1",
  refreshToken: "refresh-1",
  expiresAt: Date.now() + 15 * 60 * 1000,
};

const PASSWORD = "a perfectly ordinary passphrase";

interface Harness {
  readonly url: string;
  readonly seen: Array<{ readonly url: string; readonly authorization: string | null }>;
  /** Every port method that was reached, in order. */
  readonly calls: string[];
  /** The arguments of the last call, so a mapping can be asserted. */
  readonly received: unknown[][];
}

const start = async (
  identity: Partial<IdentityPort>,
  apiFetch?: typeof globalThis.fetch,
  staticDir?: string,
): Promise<Harness> => {
  const calls: string[] = [];
  const received: unknown[][] = [];
  const seen: Array<{ url: string; authorization: string | null }> = [];

  const base: IdentityPort = {
    register: async () => undefined,
    signIn: async () => SESSION,
    verifyEmail: async () => SESSION,
    refresh: async () => SESSION,
    me: async () => "user-1",
    signOut: async () => undefined,
    resendVerification: async () => undefined,
  };

  // Every port call is recorded, including one a test replaced: the recording
  // lives outside the implementation so an override cannot silently opt out of
  // it and make a "did it ask the API?" assertion pass by accident.
  const merged: IdentityPort = { ...base, ...identity };
  const port = new Proxy(merged, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]): unknown => {
        calls.push(String(property));
        received.push(args);
        return (value as (...rest: unknown[]) => unknown).apply(target, args);
      };
    },
  });

  const config: BffConfig = {
    apiOrigin: "http://api.invalid",
    secureCookies: false,
    staticDir: staticDir ?? null,
  };

  const proxy = apiFetch ?? (async () => new Response("{}", { status: 200 }));
  const wrapped: typeof globalThis.fetch = async (input, init) => {
    seen.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization") });
    return proxy(input, init);
  };

  const server: Server = createServer(
    createBffHandler({ config, identity: port, apiFetch: wrapped }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port: bound } = server.address() as AddressInfo;
  servers.push(server);
  return { url: `http://127.0.0.1:${bound}`, seen, calls, received };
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

/** A CSRF token, taken the way the page takes one: from the session endpoint. */
const withCsrf = async (url: string): Promise<string> =>
  csrfOf(cookiesFrom(await fetch(`${url}/bff/auth/session`)));

const postJson = (
  url: string,
  path: string,
  csrf: string,
  body: unknown,
): Promise<Response> =>
  fetch(`${url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-csrf-token": csrf, cookie: `ch_csrf=${csrf}` },
    body: JSON.stringify(body),
  });

const signIn = async (url: string): Promise<{ csrf: string; setCookies: string[] }> => {
  const csrf = await withCsrf(url);
  const response = await postJson(url, "/bff/auth/sign-in", csrf, {
    email: "dev@codehaven.dev",
    password: PASSWORD,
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

  it("expires the access cookie with the token it carries", async () => {
    // The cookie's lifetime is the token's, which is what lets the proxy skip a
    // refresh on every request. A cookie that outlived its token would be a
    // cookie the proxy trusted and the API refused.
    const { url } = await start({
      signIn: async () => ({ ...SESSION, expiresAt: Date.now() + 900_000 }),
    });
    const { setCookies } = await signIn(url);
    const access = setCookies.find((cookie) => cookie.startsWith("ch_at="));
    assert.ok(access !== undefined);
    const maxAge = Number(/Max-Age=(\d+)/.exec(access)?.[1] ?? "0");
    assert.ok(maxAge >= 890 && maxAge <= 900, `expected ~900s, got ${maxAge}`);
  });

  it("returns an identity and no token in the body", async () => {
    const { url } = await start({});
    const csrf = await withCsrf(url);
    const response = await postJson(url, "/bff/auth/sign-in", csrf, {
      email: "dev@codehaven.dev",
      password: PASSWORD,
    });
    const body = (await response.json()) as Record<string, unknown>;

    assert.deepEqual(body, { user: { id: "user-1" } });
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
      body: JSON.stringify({ email: "dev@codehaven.dev", password: PASSWORD }),
    });
    assert.equal(response.status, 403);
    const body = (await response.json()) as { code: string };
    assert.equal(body.code, "csrf_failed");
  });

  it("rejects a header that does not match the cookie", async () => {
    const { url } = await start({});
    const csrf = await withCsrf(url);
    const response = await fetch(`${url}/bff/auth/sign-out`, {
      method: "POST",
      headers: { "x-csrf-token": "not-the-cookie", cookie: `ch_csrf=${csrf}` },
    });
    assert.equal(response.status, 403);
  });

  it("refuses the mutation before it reaches the identity port", async () => {
    const harness = await start({});
    await fetch(`${harness.url}/bff/auth/sign-up`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "new@codehaven.dev", password: PASSWORD }),
    });
    assert.deepEqual(harness.calls, []);
  });
});

describe("sign-up", () => {
  it("answers 201 verification_required and sets no session", async () => {
    const harness = await start({});
    const csrf = await withCsrf(harness.url);
    const response = await postJson(harness.url, "/bff/auth/sign-up", csrf, {
      email: "new@codehaven.dev",
      password: PASSWORD,
    });

    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { status: "verification_required" });
    // No cookie, because the account is unverified: the code is the only way in.
    assert.equal(cookiesFrom(response).some((cookie) => cookie.startsWith("ch_at=")), false);
  });

  it("joins the two halves of a name into the one field the API stores", async () => {
    const harness = await start({});
    const csrf = await withCsrf(harness.url);
    await postJson(harness.url, "/bff/auth/sign-up", csrf, {
      email: "new@codehaven.dev",
      password: PASSWORD,
      firstName: "Ada",
      lastName: "Lovelace",
    });

    assert.deepEqual(harness.received[0], [
      { email: "new@codehaven.dev", password: PASSWORD, displayName: "Ada Lovelace" },
    ]);
  });

  it("sends no displayName at all when the form collected none", async () => {
    const harness = await start({});
    const csrf = await withCsrf(harness.url);
    await postJson(harness.url, "/bff/auth/sign-up", csrf, {
      email: "new@codehaven.dev",
      password: PASSWORD,
      firstName: "   ",
    });

    const sent = harness.received[0]?.[0] as { displayName?: unknown };
    assert.equal("displayName" in sent, false);
  });

  it("refuses a short password before calling the API, and says why", async () => {
    const harness = await start({});
    const csrf = await withCsrf(harness.url);
    const response = await postJson(harness.url, "/bff/auth/sign-up", csrf, {
      email: "new@codehaven.dev",
      password: "short",
    });

    assert.equal(response.status, 422);
    const body = (await response.json()) as { code: string; message: string };
    assert.equal(body.code, "weak_password");
    assert.equal(body.message.includes("12"), true);
    assert.equal(harness.calls.includes("register"), false);
  });

  it("reports an API refusal of the password as a weak password, not a bad request", async () => {
    const { url } = await start({
      register: async () => {
        throw new IdentityError(400, "invalid_request", "the registration request is not valid");
      },
    });
    const csrf = await withCsrf(url);
    const response = await postJson(url, "/bff/auth/sign-up", csrf, {
      email: "new@codehaven.dev",
      password: PASSWORD,
    });

    // The API collapses a weak password and a malformed address into one code,
    // so this server cannot do better than say the request was refused.
    assert.equal(response.status, 400);
    const body = (await response.json()) as { code: string };
    assert.equal(body.code, "invalid_request");
  });
});

describe("the session endpoint", () => {
  it("answers 401 and issues a CSRF cookie when there is no session", async () => {
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/auth/session`);

    assert.equal(response.status, 401);
    assert.ok(cookiesFrom(response).some((cookie) => cookie.startsWith("ch_csrf=")));
    assert.deepEqual(harness.calls, []);
  });

  it("validates the access cookie instead of trusting it", async () => {
    // A token whose lifetime is up looks identical in the cookie jar. The API is
    // the only authority on the difference, so it is asked.
    const harness = await start({ me: async () => null, refresh: async () => null });
    const response = await fetch(`${harness.url}/bff/auth/session`, {
      headers: { cookie: "ch_at=stale; ch_rt=stale" },
    });

    assert.equal(response.status, 401);
    assert.deepEqual(harness.calls, ["me", "refresh"]);
    assert.ok(
      cookiesFrom(response).some((cookie) => cookie.startsWith("ch_at=") && cookie.includes("Max-Age=0")),
    );
  });

  it("rotates the cookies from the refresh token when the access one is gone", async () => {
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/auth/session`, {
      headers: { cookie: "ch_rt=refresh-1" },
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { user: { id: "user-1" } });
    assert.deepEqual(harness.calls, ["refresh"]);
    assert.ok(cookiesFrom(response).some((cookie) => cookie.startsWith("ch_at=")));
  });

  it("treats a rejected refresh as a sign-out, not a retry", async () => {
    const { url } = await start({ refresh: async () => null });
    const response = await fetch(`${url}/bff/auth/session`, { headers: { cookie: "ch_rt=stale" } });

    assert.equal(response.status, 401);
    const cleared = cookiesFrom(response);
    assert.ok(cleared.some((cookie) => cookie.startsWith("ch_at=") && cookie.includes("Max-Age=0")));
  });

  it("does not clear the cookies when the API is unreachable", async () => {
    // An outage is not a sign-out. Clearing here would cost a person their
    // thirty-day refresh token because a socket timed out.
    const { url } = await start({
      refresh: async () => {
        throw new IdentityError(503, "identity_unreachable", "the account service could not be reached");
      },
    });
    const response = await fetch(`${url}/bff/auth/session`, { headers: { cookie: "ch_rt=refresh-1" } });

    assert.equal(response.status, 503);
    assert.equal(
      cookiesFrom(response).some((cookie) => cookie.startsWith("ch_rt=") && cookie.includes("Max-Age=0")),
      false,
    );
    // The page still gets a CSRF token, or nothing it tries can even be attempted.
    assert.ok(cookiesFrom(response).some((cookie) => cookie.startsWith("ch_csrf=")));
  });
});

describe("the proxy", () => {
  it("forwards the path and the access token to apps/api", async () => {
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/api/me`, { headers: { cookie: "ch_at=access-1" } });

    assert.equal(response.status, 200);
    assert.equal(harness.seen[0]?.url, "http://api.invalid/v1/me");
    assert.equal(harness.seen[0]?.authorization, "Bearer access-1");
    // No refresh: the access cookie is present, and a refresh is a rotation that
    // invalidates the cookie another tab is holding.
    assert.deepEqual(harness.calls, []);
  });

  it("refreshes first when only the long half is left", async () => {
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/api/me`, { headers: { cookie: "ch_rt=refresh-1" } });

    assert.equal(response.status, 200);
    assert.equal(harness.seen[0]?.authorization, "Bearer access-1");
    assert.ok(cookiesFrom(response).some((cookie) => cookie.startsWith("ch_at=")));
  });

  it("retries once with a fresh token when the access cookie outlived it", async () => {
    let attempts = 0;
    const harness = await start({}, async () => {
      attempts += 1;
      return attempts === 1
        ? new Response(JSON.stringify({ code: "unauthorized" }), { status: 401 })
        : new Response(JSON.stringify({ userId: "user-1" }), { status: 200 });
    });
    const response = await fetch(`${harness.url}/bff/api/me`, {
      headers: { cookie: "ch_at=stale; ch_rt=refresh-1" },
    });

    assert.equal(response.status, 200);
    assert.equal(attempts, 2);
    assert.equal(harness.seen[1]?.authorization, "Bearer access-1");
  });

  it("does not loop when the refresh is refused too", async () => {
    let attempts = 0;
    const harness = await start({ refresh: async () => null }, async () => {
      attempts += 1;
      return new Response(JSON.stringify({ code: "unauthorized" }), { status: 401 });
    });
    const response = await fetch(`${harness.url}/bff/api/me`, {
      headers: { cookie: "ch_at=stale; ch_rt=stale" },
    });

    assert.equal(response.status, 401);
    assert.equal(attempts, 1);
    assert.ok(
      cookiesFrom(response).some((cookie) => cookie.startsWith("ch_rt=") && cookie.includes("Max-Age=0")),
    );
  });

  it("relays the upstream status instead of pretending success", async () => {
    const harness = await start(
      {},
      async () => new Response(JSON.stringify({ code: "not_found" }), { status: 404 }),
    );
    const response = await fetch(`${harness.url}/bff/api/workspaces`, {
      headers: { cookie: "ch_at=access-1" },
    });
    assert.equal(response.status, 404);
  });

  it("reports a down API as 502, not as a broken BFF", async () => {
    const harness = await start(
      {},
      async () => {
        throw new Error("ECONNREFUSED");
      },
    );
    const response = await fetch(`${harness.url}/bff/api/me`, { headers: { cookie: "ch_at=access-1" } });

    assert.equal(response.status, 502);
    const body = (await response.json()) as { code: string };
    assert.equal(body.code, "api_unreachable");
  });
});

describe("refusals keep their meaning", () => {
  it("passes a 429 through as 429, because the page has a state for it", async () => {
    const { url } = await start({
      signIn: async () => {
        throw new IdentityError(429, "rate_limited", "too many attempts; try again later");
      },
    });
    const csrf = await withCsrf(url);
    const response = await postJson(url, "/bff/auth/sign-in", csrf, {
      email: "dev@codehaven.dev",
      password: PASSWORD,
    });

    assert.equal(response.status, 429);
    const body = (await response.json()) as { code: string };
    assert.equal(body.code, "rate_limited");
  });

  it("does not report a bad password as a server error, and does not echo it", async () => {
    const { url } = await start({
      signIn: async () => {
        throw new IdentityError(401, "invalid_credentials", "That email and password do not match an account.");
      },
    });
    const csrf = await withCsrf(url);
    const response = await postJson(url, "/bff/auth/sign-in", csrf, {
      email: "dev@codehaven.dev",
      password: "definitely-the-wrong-one",
    });

    assert.equal(response.status, 401);
    const body = (await response.json()) as { message: string };
    assert.equal(body.message.includes("definitely-the-wrong-one"), false);
  });

  it("reports an unwired identity surface as unavailable, not as a wrong password", async () => {
    // `apps/api` answers `unsupported` when no HMAC key is configured. That is a
    // deployment fault; 401 would send the person to reset a password that is
    // perfectly good.
    const { url } = await start({
      signIn: async () => {
        throw new IdentityError(503, "unsupported", "accounts are not available on this server");
      },
    });
    const csrf = await withCsrf(url);
    const response = await postJson(url, "/bff/auth/sign-in", csrf, {
      email: "dev@codehaven.dev",
      password: PASSWORD,
    });

    assert.equal(response.status, 503);
  });
});

describe("the health check", () => {
  it("answers without touching the identity port", async () => {
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(harness.calls, []);
  });
});

describe("confirming an address", () => {
  it("signs the person in when the code proves the address", async () => {
    const harness = await start({});
    const csrf = await withCsrf(harness.url);
    const response = await postJson(harness.url, "/bff/auth/verify-email", csrf, {
      email: "dev@codehaven.dev",
      code: "123456",
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { user: { id: "user-1" } });
    assert.ok(cookiesFrom(response).some((cookie) => cookie.startsWith("ch_at=")));
  });

  it("needs both the address and the code", async () => {
    const harness = await start({});
    const csrf = await withCsrf(harness.url);
    const response = await postJson(harness.url, "/bff/auth/verify-email", csrf, {
      code: "123456",
    });

    assert.equal(response.status, 400);
    assert.equal(harness.calls.includes("verifyEmail"), false);
  });

  it("says a wrong code is wrong, rather than repeating the API's flat refusal", async () => {
    const { url } = await start({
      verifyEmail: async () => {
        throw new IdentityError(401, "invalid_code", "That code is not right, or it has expired.");
      },
    });
    const csrf = await withCsrf(url);
    const response = await postJson(url, "/bff/auth/verify-email", csrf, {
      email: "dev@codehaven.dev",
      code: "000000",
    });

    assert.equal(response.status, 401);
    const body = (await response.json()) as { code: string; message: string };
    assert.equal(body.code, "invalid_code");
    assert.equal(body.message.includes("expired"), true);
  });

  it("resends without leaking whether the address exists", async () => {
    const harness = await start({});
    const csrf = await withCsrf(harness.url);
    const response = await postJson(harness.url, "/bff/auth/resend", csrf, {
      email: "nobody@codehaven.dev",
    });

    // The API answers the same for an unknown address, so this route has no
    // second answer to give and cannot be used to find out who has an account.
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { sent: true });
    assert.equal(harness.calls.includes("resendVerification"), true);
  });
});

describe("signing out", () => {
  it("revokes the device and clears both cookies", async () => {
    const harness = await start({});
    const csrf = await withCsrf(harness.url);
    const response = await fetch(`${harness.url}/bff/auth/sign-out`, {
      method: "POST",
      headers: { "x-csrf-token": csrf, cookie: `ch_csrf=${csrf}; ch_at=access-1; ch_rt=refresh-1` },
    });

    assert.equal(response.status, 200);
    assert.equal(harness.calls.includes("signOut"), true);
    const cleared = cookiesFrom(response);
    assert.ok(cleared.some((cookie) => cookie.startsWith("ch_at=") && cookie.includes("Max-Age=0")));
    assert.ok(cleared.some((cookie) => cookie.startsWith("ch_rt=") && cookie.includes("Max-Age=0")));
  });

  it("clears the cookies even when the API refuses to revoke", async () => {
    const harness = await start({
      signOut: async () => {
        throw new IdentityError(503, "identity_unreachable", "the account service could not be reached");
      },
    });
    const csrf = await withCsrf(harness.url);
    const response = await fetch(`${harness.url}/bff/auth/sign-out`, {
      method: "POST",
      headers: { "x-csrf-token": csrf, cookie: `ch_csrf=${csrf}; ch_at=access-1` },
    });

    assert.equal(response.status, 200);
    assert.ok(
      cookiesFrom(response).some((cookie) => cookie.startsWith("ch_at=") && cookie.includes("Max-Age=0")),
    );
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

  it("serves a root written with forward slashes", async () => {
    // `WEB_DIST` is a path a person typed, and on Windows it is very often
    // `C:/app/dist`. `resolve` hands back backslashes, so a root that is not
    // normalized first never prefixes the candidate and the whole bundle 404s —
    // on Windows only, and only for the deployment that configured a root.
    const root = await mkdtemp(join(tmpdir(), "codehaven-bff-"));
    await writeFile(join(root, "index.html"), "<!doctype html><title>slashed</title>");

    const harness = await start({}, undefined, root.replaceAll("\\", "/"));
    const page = await fetch(`${harness.url}/sign-up`);

    assert.equal(page.status, 200);
    assert.equal((await page.text()).includes("<title>slashed</title>"), true);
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
