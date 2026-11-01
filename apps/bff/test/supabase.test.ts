import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AuthError, authorizeUrl, createGoTrue } from "../src/supabase.ts";

/**
 * `createGoTrue` is the only place that knows GoTrue's dialect, so it is the only
 * place that can get its status mapping wrong. These tests inject `fetch`: the
 * provider is never contacted.
 */
const gotrue = (respond: (url: string, init: RequestInit | undefined) => Response | Promise<Response>) => {
  const seen: Array<{ url: string; headers: Headers; body: unknown }> = [];
  const port = createGoTrue({
    url: "https://identity.invalid/",
    publishableKey: "pk-test",
    fetch: async (input, init) => {
      const headers = new Headers(init?.headers);
      seen.push({
        url: String(input),
        headers,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      return respond(String(input), init);
    },
  });
  return { port, seen };
};

const failure = async (promise: Promise<unknown>): Promise<AuthError> => {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof AuthError, `expected an AuthError, got ${String(error)}`);
    return error;
  }
  throw new Error("expected the call to fail");
};

const session = (overrides: Record<string, unknown> = {}): Response =>
  new Response(
    JSON.stringify({
      access_token: "at",
      refresh_token: "rt",
      expires_at: 1_800_000_000,
      user: { id: "u-1", email: "dev@codehaven.dev" },
      ...overrides,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );

const rejected = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("the provider's dialect is translated once, here", () => {
  it("sends the publishable key as `apikey` and never as a bearer token", async () => {
    const { port, seen } = gotrue(() => session());
    await port.signIn("dev@codehaven.dev", "a-long-enough-password");

    assert.equal(seen[0]?.headers.get("apikey"), "pk-test");
    assert.equal(seen[0]?.headers.get("authorization"), null);
    assert.equal(seen[0]?.url, "https://identity.invalid/auth/v1/token?grant_type=password");
  });

  it("converts `expires_at` from seconds to milliseconds", async () => {
    const { port } = gotrue(() => session({ expires_at: 1_800_000_000 }));
    const result = await port.signIn("dev@codehaven.dev", "a-long-enough-password");
    assert.equal(result.expiresAt, 1_800_000_000_000);
  });

  it("reads both error shapes GoTrue uses", async () => {
    const modern = gotrue(() => rejected(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" }));
    const legacy = gotrue(() =>
      rejected(400, { error: "invalid_grant", error_description: "Invalid login credentials" }),
    );

    const a = await failure(modern.port.signIn("a@b.co", "x"));
    const b = await failure(legacy.port.signIn("a@b.co", "x"));

    assert.equal(a.code, "invalid_credentials");
    assert.equal(b.code, "invalid_grant");
  });

  it("answers 401 for wrong credentials, not the provider's 400", async () => {
    const { port } = gotrue(() => rejected(400, { error_code: "invalid_credentials", msg: "no" }));
    const error = await failure(port.signIn("a@b.co", "x"));
    // A client branching on status would read 400 as "malformed form".
    assert.equal(error.status, 401);
  });

  it("keeps a rate limit as 429", async () => {
    const { port } = gotrue(() =>
      rejected(429, { error_code: "over_request_rate_limit", msg: "too many requests" }),
    );
    const error = await failure(port.signIn("a@b.co", "x"));
    assert.equal(error.status, 429);
  });

  it("reports a provider outage as 502, not as this server's fault", async () => {
    const { port } = gotrue(() => rejected(500, {}));
    const error = await failure(port.signIn("a@b.co", "x"));
    assert.equal(error.status, 502);
  });

  it("reports an unreachable provider as 503, not as a bad password", async () => {
    const { port } = gotrue(() => {
      throw new Error("ECONNREFUSED");
    });
    const error = await failure(port.signIn("a@b.co", "x"));
    assert.equal(error.status, 503);
    assert.equal(error.code, "identity_unreachable");
  });
});

describe("sign-up", () => {
  it("is a verification step, not a failure, when the provider withholds a session", async () => {
    const { port } = gotrue(() => new Response(JSON.stringify({ id: "u-1", email: "a@b.co" }), { status: 200 }));
    const result = await port.signUp({ email: "a@b.co", password: "a-long-enough-password" });
    assert.deepEqual(result, { status: "verification_required", session: null });
  });

  it("carries the names as user metadata and omits them when absent", async () => {
    const named = gotrue(() => session());
    await named.port.signUp({ email: "a@b.co", password: "a-long-enough-password", firstName: "Ada" });
    assert.deepEqual(named.seen[0]?.body, {
      email: "a@b.co",
      password: "a-long-enough-password",
      data: { first_name: "Ada" },
    });

    const bare = gotrue(() => session());
    await bare.port.signUp({ email: "a@b.co", password: "a-long-enough-password" });
    assert.deepEqual(bare.seen[0]?.body, { email: "a@b.co", password: "a-long-enough-password" });
  });
});

describe("confirmation", () => {
  it("verifies with the token, not with a redirect URL", async () => {
    const { port, seen } = gotrue(() => session());
    await port.verifyEmail("a@b.co", "123456");

    assert.equal(seen[0]?.url, "https://identity.invalid/auth/v1/verify");
    // The URL form lands on SITE_URL with the session in the fragment, which hands
    // the browser a token this design exists to keep away from it.
    assert.deepEqual(seen[0]?.body, { type: "signup", email: "a@b.co", token: "123456" });
  });

  it("signs out with the access token as the bearer", async () => {
    const { port, seen } = gotrue(() => new Response(null, { status: 204 }));
    await port.signOut("at-1");
    assert.equal(seen[0]?.headers.get("authorization"), "Bearer at-1");
  });
});

describe("the OAuth hand-off", () => {
  it("asks for PKCE with S256 and names where to come back to", () => {
    const url = new URL(
      authorizeUrl({
        supabaseUrl: "https://identity.invalid",
        provider: "github",
        redirectTo: "https://app.invalid/bff/auth/oauth/callback",
        codeChallenge: "challenge-1",
      }),
    );

    assert.equal(url.pathname, "/auth/v1/authorize");
    assert.equal(url.searchParams.get("code_challenge"), "challenge-1");
    assert.equal(url.searchParams.get("code_challenge_method"), "s256");
    assert.equal(url.searchParams.get("redirect_to"), "https://app.invalid/bff/auth/oauth/callback");
    // The implicit flow would be `?redirect_to=` with no challenge — the session
    // would come back in the fragment, readable by the page.
    assert.equal(url.searchParams.get("code_challenge") === null, false);
  });

  it("exchanges the code as the pkce grant, with the verifier the browser never saw", async () => {
    const { port, seen } = gotrue(() => session());
    await port.exchangeCode("auth-code-1", "verifier-1");

    assert.equal(seen[0]?.url, "https://identity.invalid/auth/v1/token?grant_type=pkce");
    assert.deepEqual(seen[0]?.body, { auth_code: "auth-code-1", code_verifier: "verifier-1" });
  });
});
