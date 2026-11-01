import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AuthError, authorizeUrl, createGoTrue, isOAuthProvider } from "../src/supabase.ts";

/**
 * The GoTrue client, which is now one call.
 *
 * Everything about accounts moved into `apps/api`; what is left is the exchange
 * that ends an OAuth handshake. These tests are about the two things that call
 * must get right: it spends the code with the verifier this server kept, and it
 * carries forward nothing but an address the provider confirmed.
 */

const URL_ = "https://supabase.invalid";
const KEY = "sb_publishable_test";

const goTrueWith = (
  respond: (request: {
    readonly url: string;
    readonly headers: Headers;
    readonly body: unknown;
  }) => Response,
) => {
  const seen: Array<{ url: string; headers: Headers; body: unknown }> = [];
  const client = createGoTrue({
    url: URL_,
    publishableKey: KEY,
    fetch: async (input, init) => {
      const request = {
        url: String(input),
        headers: new Headers(init?.headers),
        body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
      };
      seen.push(request);
      return respond(request);
    },
  });
  return { client, seen };
};

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("the authorize URL", () => {
  it("names the provider, the return leg and a sha-256 challenge", () => {
    const url = new URL(
      authorizeUrl({
        supabaseUrl: URL_,
        provider: "github",
        redirectTo: "http://127.0.0.1:4300/bff/auth/oauth/callback",
        codeChallenge: "a".repeat(43),
      }),
    );

    assert.equal(url.origin, URL_);
    assert.equal(url.pathname, "/auth/v1/authorize");
    assert.equal(url.searchParams.get("provider"), "github");
    assert.equal(
      url.searchParams.get("redirect_to"),
      "http://127.0.0.1:4300/bff/auth/oauth/callback",
    );
    assert.equal(url.searchParams.get("code_challenge"), "a".repeat(43));
    // s256, never `plain`: the whole point is that the URL cannot be spent.
    assert.equal(url.searchParams.get("code_challenge_method"), "s256");
    // Nothing in the fragment: the implicit flow is what this design refuses.
    assert.equal(url.hash, "");
  });

  it("tolerates a configured URL with a trailing slash", () => {
    const url = new URL(
      authorizeUrl({
        supabaseUrl: "https://supabase.invalid/",
        provider: "github",
        redirectTo: "http://bff.invalid/bff/auth/oauth/callback",
        codeChallenge: "b".repeat(43),
      }),
    );
    assert.equal(url.pathname, "/auth/v1/authorize");
  });
});

describe("the provider set", () => {
  it("offers GitHub and nothing else", () => {
    assert.equal(isOAuthProvider("github"), true);
    assert.equal(isOAuthProvider("google"), false);
    assert.equal(isOAuthProvider("GitHub"), false);
    assert.equal(isOAuthProvider(""), false);
  });
});

describe("the exchange", () => {
  it("spends the code with the verifier and returns only the address", async () => {
    const { client, seen } = goTrueWith(() =>
      jsonResponse(200, {
        access_token: "supabase-access-token",
        refresh_token: "supabase-refresh-token",
        user: {
          id: "supabase-user",
          email: "Dev@CodeHaven.dev",
          email_confirmed_at: "2026-01-01T00:00:00Z",
        },
      }),
    );

    const identity = await client.exchangeCode("the-auth-code", "the-verifier");

    assert.equal(seen.length, 1);
    const request = seen[0];
    assert.ok(request !== undefined);
    assert.equal(request.url, `${URL_}/auth/v1/token?grant_type=pkce`);
    // GoTrue names the PKCE grant `pkce` and takes the code as `auth_code`.
    assert.deepEqual(request.body, {
      auth_code: "the-auth-code",
      code_verifier: "the-verifier",
    });
    assert.equal(request.headers.get("apikey"), KEY);

    // The address, and nothing else: no Supabase token, no provider id, no
    // display name. The API stores an address and derives the rest itself.
    assert.deepEqual(identity, { email: "Dev@CodeHaven.dev" });
    assert.deepEqual(Object.keys(identity), ["email"]);
  });

  it("refuses an address the provider did not confirm", async () => {
    const { client } = goTrueWith(() =>
      jsonResponse(200, {
        access_token: "supabase-access-token",
        user: { email: "someone@example.com" },
      }),
    );

    await assert.rejects(
      () => client.exchangeCode("code", "verifier"),
      (error: unknown) =>
        error instanceof AuthError && error.status === 502 && error.code === "unconfirmed_identity",
    );
  });

  it("refuses a session with no user at all", async () => {
    const { client } = goTrueWith(() => jsonResponse(200, { access_token: "only-a-token" }));

    await assert.rejects(
      () => client.exchangeCode("code", "verifier"),
      (error: unknown) => error instanceof AuthError && error.code === "unconfirmed_identity",
    );
  });

  it("reports an unreachable provider as an outage, not a refused sign-in", async () => {
    const client = createGoTrue({
      url: URL_,
      publishableKey: KEY,
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });

    await assert.rejects(
      () => client.exchangeCode("code", "verifier"),
      (error: unknown) =>
        error instanceof AuthError && error.status === 503 && error.code === "identity_unreachable",
    );
  });

  it("keeps a rate limit a rate limit and a provider fault a 502", async () => {
    const cases: ReadonlyArray<{
      readonly status: number;
      readonly body: unknown;
      readonly expected: readonly [number, string];
    }> = [
      // A rejected verifier is an authentication failure, not a bad request.
      {
        status: 400,
        body: { error_code: "invalid_grant", msg: "invalid flow state" },
        expected: [401, "invalid_grant"],
      },
      {
        status: 429,
        body: { error_code: "over_request_rate_limit" },
        expected: [429, "over_request_rate_limit"],
      },
      { status: 500, body: { msg: "upstream exploded" }, expected: [502, "identity_error"] },
      // A challenge below 43 characters lands here, and it is this server's bug.
      {
        status: 400,
        body: { error_code: "validation_failed", msg: "code challenge too short" },
        expected: [400, "validation_failed"],
      },
    ];

    for (const item of cases) {
      const { client } = goTrueWith(() => jsonResponse(item.status, item.body));
      await assert.rejects(
        () => client.exchangeCode("code", "verifier"),
        (error: unknown) =>
          error instanceof AuthError &&
          error.status === item.expected[0] &&
          error.code === item.expected[1],
      );
    }
  });

  it("does not echo the provider's message as if it were its own", async () => {
    const { client } = goTrueWith(() =>
      jsonResponse(400, { error_code: "validation_failed", msg: "code challenge too short" }),
    );

    await assert.rejects(
      () => client.exchangeCode("code", "verifier"),
      (error: unknown) =>
        error instanceof AuthError && error.message === "code challenge too short",
    );
  });
});
