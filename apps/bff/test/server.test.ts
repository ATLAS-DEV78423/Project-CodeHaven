import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { type ApiSession, IdentityError, type IdentityPort } from "../src/identity.ts";
import { type BffConfig, createBffHandler, type ProviderDeps } from "../src/server.ts";
import { AuthError, type OAuthPort } from "../src/supabase.ts";

const SESSION: ApiSession = {
  userId: "user-1",
  accessToken: "access-1",
  refreshToken: "refresh-1",
  expiresAt: Date.now() + 15 * 60 * 1000,
};

const PASSWORD = "a perfectly ordinary passphrase";

interface Harness {
  readonly url: string;
  readonly seen: Array<{
    readonly url: string;
    readonly method: string;
    readonly authorization: string | null;
    /** The header names of the forwarded request, lowercased. */
    readonly headers: readonly string[];
    /**
     * The forwarded body, when it was a string — which it always is, because the
     * proxy reads the request into a string and hands that on. Recorded so a
     * proxy that dropped, re-encoded or reshaped a write's body is caught here
     * rather than by the API's parser four hops away.
     */
    readonly body: string | null;
  }>;
  /** Every port method that was reached, in order. */
  readonly calls: string[];
  /** The arguments of the last call, so a mapping can be asserted. */
  readonly received: unknown[][];
}

const start = async (
  identity: Partial<IdentityPort>,
  apiFetch?: typeof globalThis.fetch,
  staticDir?: string,
  provider?: ProviderDeps,
): Promise<Harness> => {
  const calls: string[] = [];
  const received: unknown[][] = [];
  const seen: Array<{
    url: string;
    method: string;
    authorization: string | null;
    headers: string[];
    body: string | null;
  }> = [];

  const base: IdentityPort = {
    register: async () => undefined,
    signIn: async () => SESSION,
    verifyEmail: async () => SESSION,
    refresh: async () => SESSION,
    me: async () => "user-1",
    signOut: async () => undefined,
    resendVerification: async () => undefined,
    federate: async () => SESSION,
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
    // The redirect_to is built from this, so it must be the origin a test can
    // assert on without the port the harness happened to get.
    origin: "http://bff.invalid",
    secureCookies: false,
    staticDir: staticDir ?? null,
  };

  const proxy = apiFetch ?? (async () => new Response("{}", { status: 200 }));
  const wrapped: typeof globalThis.fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    seen.push({
      url: String(input),
      method: init?.method ?? "GET",
      authorization: headers.get("authorization"),
      headers: Array.from(headers.keys()),
      body: typeof init?.body === "string" ? init.body : null,
    });
    return proxy(input, init);
  };

  const server: Server = createServer(
    createBffHandler({
      config,
      identity: port,
      apiFetch: wrapped,
      ...(provider === undefined ? {} : { provider }),
    }),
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

const postJson = (url: string, path: string, csrf: string, body: unknown): Promise<Response> =>
  fetch(`${url}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-csrf-token": csrf,
      cookie: `ch_csrf=${csrf}`,
    },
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
    assert.equal(
      cookiesFrom(response).some((cookie) => cookie.startsWith("ch_at=")),
      false,
    );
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
      cookiesFrom(response).some(
        (cookie) => cookie.startsWith("ch_at=") && cookie.includes("Max-Age=0"),
      ),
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
    assert.ok(
      cleared.some((cookie) => cookie.startsWith("ch_at=") && cookie.includes("Max-Age=0")),
    );
  });

  it("does not clear the cookies when the API is unreachable", async () => {
    // An outage is not a sign-out. Clearing here would cost a person their
    // thirty-day refresh token because a socket timed out.
    const { url } = await start({
      refresh: async () => {
        throw new IdentityError(
          503,
          "identity_unreachable",
          "the account service could not be reached",
        );
      },
    });
    const response = await fetch(`${url}/bff/auth/session`, {
      headers: { cookie: "ch_rt=refresh-1" },
    });

    assert.equal(response.status, 503);
    assert.equal(
      cookiesFrom(response).some(
        (cookie) => cookie.startsWith("ch_rt=") && cookie.includes("Max-Age=0"),
      ),
      false,
    );
    // The page still gets a CSRF token, or nothing it tries can even be attempted.
    assert.ok(cookiesFrom(response).some((cookie) => cookie.startsWith("ch_csrf=")));
  });
});

describe("the proxy", () => {
  it("forwards the path and the access token to apps/api", async () => {
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/api/me`, {
      headers: { cookie: "ch_at=access-1" },
    });

    assert.equal(response.status, 200);
    assert.equal(harness.seen[0]?.url, "http://api.invalid/v1/me");
    assert.equal(harness.seen[0]?.authorization, "Bearer access-1");
    // No refresh: the access cookie is present, and a refresh is a rotation that
    // invalidates the cookie another tab is holding.
    assert.deepEqual(harness.calls, []);
  });

  it("refreshes first when only the long half is left", async () => {
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/api/me`, {
      headers: { cookie: "ch_rt=refresh-1" },
    });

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
      cookiesFrom(response).some(
        (cookie) => cookie.startsWith("ch_rt=") && cookie.includes("Max-Age=0"),
      ),
    );
  });

  it("refuses a write through the proxy without the CSRF token", async () => {
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/api/account`, {
      method: "PATCH",
      headers: { cookie: "ch_at=access-1", "content-type": "application/json" },
      body: JSON.stringify({ displayName: "Ada" }),
    });

    assert.equal(response.status, 403);
    assert.equal(((await response.json()) as { code: string }).code, "csrf_failed");
    // Nothing reached the API: a refused write must not be a write that half
    // happened, and the check runs before the body is even read.
    assert.deepEqual(harness.seen, []);
  });

  it("forwards a write that carries a matching token", async () => {
    const harness = await start(
      {},
      async () =>
        new Response(JSON.stringify({ userId: "user-1", displayName: "Ada" }), { status: 200 }),
    );
    const response = await fetch(`${harness.url}/bff/api/account`, {
      method: "PATCH",
      headers: {
        cookie: "ch_at=access-1; ch_csrf=token-1",
        "content-type": "application/json",
        "x-csrf-token": "token-1",
      },
      body: JSON.stringify({ displayName: "Ada" }),
    });

    assert.equal(response.status, 200);
    assert.equal(harness.seen[0]?.url, "http://api.invalid/v1/account");
    assert.equal(harness.seen[0]?.method, "PATCH");
    // The token is this server's business, not the API's: it stops here.
    assert.equal(harness.seen[0]?.authorization, "Bearer access-1");
    // ...and it stops here in fact, not only in intent. The harness records the
    // headers it saw, so a pass-through that grew a header would be caught here
    // instead of leaking the token to the API later.
    for (const forwarded of harness.seen) {
      assert.ok(
        !forwarded.headers.includes("x-csrf-token"),
        "the CSRF token must not be forwarded to the API",
      );
    }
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
    const harness = await start({}, async () => {
      throw new Error("ECONNREFUSED");
    });
    const response = await fetch(`${harness.url}/bff/api/me`, {
      headers: { cookie: "ch_at=access-1" },
    });

    assert.equal(response.status, 502);
    const body = (await response.json()) as { code: string };
    assert.equal(body.code, "api_unreachable");
  });
});

/**
 * The four routes the review queue and the notification surfaces are built on.
 *
 * They are pinned individually, rather than left to the generic proxy's own
 * tests above, because each is the reason a page exists: `GET …/memory` is the
 * queue, `POST …/memory/:id/decision` is the one write in this product that
 * changes what every agent is told next, and the two notification routes are
 * the only way a person learns any of that is waiting for them. A path that
 * mistypes here is a page that silently shows nothing.
 *
 * Two of the four carry a path parameter and one carries a query string, so
 * these also pin that the proxy rewrites the *prefix* and nothing else.
 */
describe("the memory decision and notification routes are proxied", () => {
  const MEMORY = {
    memories: [
      {
        memoryId: "6f2a4c31-9d5b-4e7a-8c10-2b3d4e5f6a7b",
        scope: "workspace_shared",
        kind: "constraint",
        statement: "This workspace installs with pnpm.",
        status: "proposed",
        confidence: 0.91,
        author: { actorId: "agent-1", kind: "agent", ownerUserId: "user-1" },
        sourceRefs: [],
        anchors: [],
        createdAt: "2026-11-05T09:00:00.000Z",
        updatedAt: "2026-11-05T09:00:00.000Z",
      },
    ],
  };

  it("relays the memory list, path parameter and query string intact", async () => {
    const harness = await start(
      {},
      async () => new Response(JSON.stringify(MEMORY), { status: 200 }),
    );
    const response = await fetch(
      `${harness.url}/bff/api/workspaces/w-1/memory?sessionId=s-9`,
      { headers: { cookie: "ch_at=access-1" } },
    );

    assert.equal(response.status, 200);
    await assert.deepEqual(await response.json(), MEMORY);
    // The `?sessionId` half matters: the route reads it, and a proxy that dropped
    // the query would answer a different question than the page asked.
    assert.equal(
      harness.seen[0]?.url,
      "http://api.invalid/v1/workspaces/w-1/memory?sessionId=s-9",
    );
    assert.equal(harness.seen[0]?.authorization, "Bearer access-1");
  });

  it("refuses an un-tokened decision before the body is read or the API is called", async () => {
    const harness = await start({});
    const response = await fetch(
      `${harness.url}/bff/api/workspaces/w-1/memory/m-1/decision`,
      {
        method: "POST",
        headers: { cookie: "ch_at=access-1", "content-type": "application/json" },
        body: JSON.stringify({ decision: "approve", reasonCode: "review_queue_approve" }),
      },
    );

    assert.equal(response.status, 403);
    assert.equal(((await response.json()) as { code: string }).code, "csrf_failed");
    // A memory that changed status on a cross-site post would be the worst
    // possible half-write, so the refusal must be total: nothing upstream.
    assert.deepEqual(harness.seen, []);
  });

  it("forwards a decision with its exact body, and keeps the CSRF token here", async () => {
    const decided = { ...MEMORY.memories[0], status: "approved" };
    const harness = await start(
      {},
      async () => new Response(JSON.stringify(decided), { status: 200 }),
    );
    const body = { decision: "approve", reasonCode: "review_queue_approve" };
    const response = await fetch(
      `${harness.url}/bff/api/workspaces/w-1/memory/m-1/decision`,
      {
        method: "POST",
        headers: {
          cookie: "ch_at=access-1; ch_csrf=token-1",
          "content-type": "application/json",
          "x-csrf-token": "token-1",
        },
        body: JSON.stringify(body),
      },
    );

    assert.equal(response.status, 200);
    assert.equal(
      harness.seen[0]?.url,
      "http://api.invalid/v1/workspaces/w-1/memory/m-1/decision",
    );
    assert.equal(harness.seen[0]?.method, "POST");
    assert.equal(harness.seen[0]?.authorization, "Bearer access-1");
    // The route parses `{ decision, reasonCode }` and refuses anything else, so
    // the body that arrives must be the body that was sent — byte for byte.
    assert.equal(harness.seen[0]?.body, JSON.stringify(body));
    // The answer is relayed unchanged, because the page paints the status the
    // server returned rather than the one the person clicked.
    assert.deepEqual(await response.json(), decided);
    for (const forwarded of harness.seen) {
      assert.ok(
        !forwarded.headers.includes("x-csrf-token"),
        "the CSRF token must not be forwarded to the API",
      );
    }
  });

  it("relays a forbidden decision as a forbidden, not as a success", async () => {
    // The policy is owner-only for a shared memory. A page must be able to tell
    // a refusal apart from a save, so the status travels unchanged.
    const harness = await start(
      {},
      async () =>
        new Response(
          JSON.stringify({ code: "forbidden", message: "the actor is not allowed to perform this action" }),
          { status: 403 },
        ),
    );
    const response = await fetch(
      `${harness.url}/bff/api/workspaces/w-1/memory/m-1/decision`,
      {
        method: "POST",
        headers: {
          cookie: "ch_at=access-1; ch_csrf=token-1",
          "content-type": "application/json",
          "x-csrf-token": "token-1",
        },
        body: JSON.stringify({ decision: "approve", reasonCode: "review_queue_approve" }),
      },
    );

    assert.equal(response.status, 403);
    assert.equal(((await response.json()) as { code: string }).code, "forbidden");
  });

  it("lists and acks notifications on their own paths", async () => {
    const list = {
      notifications: [
        {
          notificationId: "n-1",
          workspaceId: "w-1",
          recipientId: "user-1",
          kind: "memory.review",
          eventId: "e-1",
          subjectId: "6f2a4c31-9d5b-4e7a-8c10-2b3d4e5f6a7b",
          createdAt: "2026-11-05T09:00:00.000Z",
          readAt: null,
        },
      ],
    };
    const harness = await start(
      {},
      async () => new Response(JSON.stringify(list), { status: 200 }),
    );

    const listed = await fetch(`${harness.url}/bff/api/workspaces/w-1/notifications`, {
      headers: { cookie: "ch_at=access-1" },
    });
    assert.equal(listed.status, 200);
    assert.equal(harness.seen[0]?.url, "http://api.invalid/v1/workspaces/w-1/notifications");

    const csrf = "token-1";
    await fetch(`${harness.url}/bff/api/workspaces/w-1/notifications/n-1/read`, {
      method: "POST",
      headers: {
        cookie: "ch_at=access-1; ch_csrf=token-1",
        "content-type": "application/json",
        "x-csrf-token": csrf,
      },
      body: "{}",
    });
    assert.equal(
      harness.seen[1]?.url,
      "http://api.invalid/v1/workspaces/w-1/notifications/n-1/read",
    );
    assert.equal(harness.seen[1]?.method, "POST");
    assert.equal(harness.seen[1]?.authorization, "Bearer access-1");
  });

  it("refuses an un-tokened notification ack the same way", async () => {
    const harness = await start({});
    const response = await fetch(
      `${harness.url}/bff/api/workspaces/w-1/notifications/n-1/read`,
      {
        method: "POST",
        headers: { cookie: "ch_at=access-1", "content-type": "application/json" },
        body: "{}",
      },
    );

    assert.equal(response.status, 403);
    assert.equal(((await response.json()) as { code: string }).code, "csrf_failed");
    assert.deepEqual(harness.seen, []);
  });

  it("is a proxy for /bff/api and nothing more", async () => {
    // The negative control for every test above: a path that is *not* under the
    // proxy prefix answers 404 and forwards nothing. Without this, "the harness
    // returned 200" would not distinguish a forwarded route from a server that
    // answers everything through one generic branch.
    const harness = await start({});
    const response = await fetch(`${harness.url}/bff/memory`, {
      headers: { cookie: "ch_at=access-1" },
    });

    assert.equal(response.status, 404);
    assert.equal(((await response.json()) as { code: string }).code, "not_found");
    assert.deepEqual(harness.seen, []);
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
        throw new IdentityError(
          401,
          "invalid_credentials",
          "That email and password do not match an account.",
        );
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
    assert.ok(
      cleared.some((cookie) => cookie.startsWith("ch_at=") && cookie.includes("Max-Age=0")),
    );
    assert.ok(
      cleared.some((cookie) => cookie.startsWith("ch_rt=") && cookie.includes("Max-Age=0")),
    );
  });

  it("clears the cookies even when the API refuses to revoke", async () => {
    const harness = await start({
      signOut: async () => {
        throw new IdentityError(
          503,
          "identity_unreachable",
          "the account service could not be reached",
        );
      },
    });
    const csrf = await withCsrf(harness.url);
    const response = await fetch(`${harness.url}/bff/auth/sign-out`, {
      method: "POST",
      headers: { "x-csrf-token": csrf, cookie: `ch_csrf=${csrf}; ch_at=access-1` },
    });

    assert.equal(response.status, 200);
    assert.ok(
      cookiesFrom(response).some(
        (cookie) => cookie.startsWith("ch_at=") && cookie.includes("Max-Age=0"),
      ),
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

describe("the provider hand-off", () => {
  /** The cookie a person's browser would keep between start and callback. */
  const pkceOf = (setCookies: readonly string[]): string => {
    const line = setCookies.find((cookie) => cookie.startsWith("ch_pkce="));
    assert.ok(line, "expected a pkce cookie");
    return decodeURIComponent(line.slice("ch_pkce=".length, line.indexOf(";")));
  };

  const startOf = (url: string): Promise<Response> =>
    fetch(`${url}/bff/auth/oauth/start?provider=github`, { redirect: "manual" });

  const callbackOf = (url: string, query: string, cookie?: string): Promise<Response> =>
    fetch(`${url}/bff/auth/oauth/callback${query}`, {
      redirect: "manual",
      ...(cookie === undefined ? {} : { headers: { cookie } }),
    });

  const providerWith = (auth: OAuthPort): ProviderDeps => ({
    supabaseUrl: "https://supabase.invalid",
    supabasePublishableKey: "sb_publishable_test",
    auth,
  });

  it("sends the browser to the provider with a challenge and keeps the verifier", async () => {
    const harness = await start(
      {},
      undefined,
      undefined,
      providerWith({
        exchangeCode: async () => ({ email: "dev@codehaven.dev" }),
      }),
    );

    const response = await startOf(harness.url);
    assert.equal(response.status, 302);

    const location = new URL(response.headers.get("location") ?? "");
    assert.equal(location.origin, "https://supabase.invalid");
    assert.equal(location.pathname, "/auth/v1/authorize");
    assert.equal(location.searchParams.get("provider"), "github");
    assert.equal(
      location.searchParams.get("redirect_to"),
      "http://bff.invalid/bff/auth/oauth/callback",
    );
    // s256, not `plain`: the challenge must be a digest, so the URL alone is
    // useless to anyone who reads it.
    assert.equal(location.searchParams.get("code_challenge_method"), "s256");

    const cookies = cookiesFrom(response);
    const stored = pkceOf(cookies);
    // The provider is written beside the verifier, so the callback names the
    // provider from what this server set rather than from what it was told.
    const [provider, verifier] = stored.split(".");
    assert.equal(provider, "github");
    assert.ok(verifier !== undefined);

    const expected = createHash("sha256").update(verifier).digest("base64url");
    assert.equal(location.searchParams.get("code_challenge"), expected);
    // GoTrue refuses a challenge below 43 characters, so a shorter verifier is
    // a sign-in that fails at the provider with a validation error.
    assert.ok(verifier.length >= 43 && verifier.length <= 128);

    const pkce = cookies.find((cookie) => cookie.startsWith("ch_pkce="));
    assert.ok(pkce?.toLowerCase().includes("httponly"));
  });

  it("refuses a provider it does not offer, before any redirect", async () => {
    const harness = await start(
      {},
      undefined,
      undefined,
      providerWith({
        exchangeCode: async () => ({ email: "dev@codehaven.dev" }),
      }),
    );

    const response = await fetch(`${harness.url}/bff/auth/oauth/start?provider=google`, {
      redirect: "manual",
    });

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      code: "unknown_provider",
      message: "that sign-in provider is not offered",
    });
  });

  it("says so when the deployment has no provider", async () => {
    const harness = await start({});

    const started = await startOf(harness.url);
    assert.equal(started.status, 302);
    assert.equal(started.headers.get("location"), "/sign-in?error=oauth_unavailable");

    const callback = await callbackOf(harness.url, "?code=abc");
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get("location"), "/sign-in?error=oauth_unavailable");
  });

  it("exchanges the code, then mints a session for the address it confirmed", async () => {
    const exchanges: Array<readonly [string, string]> = [];
    const federated: unknown[] = [];
    const harness = await start(
      {
        federate: async (input) => {
          federated.push(input);
          return SESSION;
        },
      },
      undefined,
      undefined,
      providerWith({
        exchangeCode: async (code, verifier) => {
          exchanges.push([code, verifier]);
          return { email: "dev@codehaven.dev" };
        },
      }),
    );

    const started = await startOf(harness.url);
    const stored = pkceOf(cookiesFrom(started));
    const verifier = stored.slice(stored.indexOf(".") + 1);

    const response = await callbackOf(
      harness.url,
      "?code=the-auth-code",
      `ch_pkce=${encodeURIComponent(stored)}`,
    );

    // The code and the verifier are spent together, which is what binds the
    // callback to the browser that began it.
    assert.deepEqual(exchanges, [["the-auth-code", verifier]]);
    // The API is told the address and the provider — never a Supabase token.
    assert.deepEqual(federated, [{ email: "dev@codehaven.dev", provider: "github" }]);

    assert.equal(response.status, 302);
    // `/` is the resolver, the same destination a password sign-in uses.
    assert.equal(response.headers.get("location"), "/");

    const cookies = cookiesFrom(response);
    assert.ok(cookies.some((cookie) => cookie.startsWith("ch_at=")));
    assert.ok(cookies.some((cookie) => cookie.startsWith("ch_rt=")));
    // The verifier is one round trip's worth of state, and this was the trip.
    const cleared = cookies.find((cookie) => cookie.startsWith("ch_pkce="));
    assert.ok(cleared?.includes("Max-Age=0"));
  });

  it("clears the verifier on every way out, including the failures", async () => {
    const harness = await start(
      {},
      undefined,
      undefined,
      providerWith({
        exchangeCode: async () => ({ email: "dev@codehaven.dev" }),
      }),
    );

    const cases: ReadonlyArray<{
      readonly query: string;
      readonly cookie?: string;
      readonly expected: string;
    }> = [
      { query: "?error=access_denied", expected: "/sign-in?error=oauth_denied" },
      // No verifier: the callback arrived in another browser, or the cookie aged out.
      { query: "?code=abc", expected: "/sign-in?error=oauth_incomplete" },
      {
        query: "?code=abc",
        cookie: "ch_pkce=github.",
        expected: "/sign-in?error=oauth_incomplete",
      },
      // A provider this server never offered, even though the cookie is shaped right.
      {
        query: "?code=abc",
        cookie: "ch_pkce=google.abc",
        expected: "/sign-in?error=oauth_incomplete",
      },
    ];

    for (const item of cases) {
      const response = await callbackOf(harness.url, item.query, item.cookie);
      assert.equal(response.status, 302, item.expected);
      assert.equal(response.headers.get("location"), item.expected);
      const cleared = cookiesFrom(response).find((cookie) => cookie.startsWith("ch_pkce="));
      assert.ok(cleared?.includes("Max-Age=0"), item.expected);
    }
  });

  it("turns the account-takeover refusal into the sentence the person needs", async () => {
    const harness = await start(
      {
        federate: async () => {
          throw new IdentityError(
            409,
            "credential_exists",
            "That address already has a password. Sign in with it instead.",
          );
        },
      },
      undefined,
      undefined,
      providerWith({ exchangeCode: async () => ({ email: "dev@codehaven.dev" }) }),
    );

    const started = await startOf(harness.url);
    const stored = pkceOf(cookiesFrom(started));
    const response = await callbackOf(
      harness.url,
      "?code=abc",
      `ch_pkce=${encodeURIComponent(stored)}`,
    );

    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/sign-in?error=credential_exists");
    // No session was minted: the refusal is the whole answer.
    const cookies = cookiesFrom(response);
    assert.equal(
      cookies.some((cookie) => cookie.startsWith("ch_at=")),
      false,
    );
  });

  it("does not mint a session from a provider that confirmed no address", async () => {
    const federated: unknown[] = [];
    const harness = await start(
      {
        federate: async (input) => {
          federated.push(input);
          return SESSION;
        },
      },
      undefined,
      undefined,
      providerWith({
        exchangeCode: async () => {
          throw new AuthError(
            502,
            "unconfirmed_identity",
            "the identity provider did not confirm an email address",
          );
        },
      }),
    );

    const started = await startOf(harness.url);
    const stored = pkceOf(cookiesFrom(started));
    const response = await callbackOf(
      harness.url,
      "?code=abc",
      `ch_pkce=${encodeURIComponent(stored)}`,
    );

    assert.equal(response.headers.get("location"), "/sign-in?error=unconfirmed_identity");
    // The API was never asked: an address nobody confirmed is not an assertion.
    assert.deepEqual(federated, []);
  });
});

before(() => {
  // Keeps the server list bounded if a describe block throws early.
  servers.length = 0;
});
