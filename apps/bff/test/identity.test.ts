import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createApiIdentity, IdentityError } from "../src/identity.ts";

/**
 * The client `apps/api` gets, with `fetch` injected.
 *
 * These are not integration tests — the live flow lives in
 * `apps/api/test/adapters/postgres-identity-live.test.ts`. What is pinned here
 * is the seam: which URL, which body, which header, and which refusal becomes
 * which sentence. That mapping is the only judgement this layer makes, so it is
 * the only thing worth asserting without a server.
 */

interface Recorded {
  readonly url: string;
  readonly method: string;
  readonly authorization: string | null;
  readonly contentType: string | null;
  readonly body: unknown;
}

const recorder = (
  respond: (call: Recorded) => Response,
): { readonly calls: Recorded[]; readonly fetch: typeof globalThis.fetch } => {
  const calls: Recorded[] = [];
  const fetchImpl: typeof globalThis.fetch = async (input, init) => {
    const call: Recorded = {
      url: String(input),
      method: init?.method ?? "GET",
      authorization: new Headers(init?.headers).get("authorization"),
      contentType: new Headers(init?.headers).get("content-type"),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    return respond(call);
  };
  return { calls, fetch: fetchImpl };
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const SESSION_BODY = {
  deviceId: "device-1",
  userId: "user-1",
  workspaceId: null,
  role: null,
  accessToken: "access-1",
  refreshToken: "refresh-1",
  accessExpiresAt: "2026-01-01T00:15:00.000Z",
  refreshExpiresAt: "2026-01-31T00:00:00.000Z",
};

const client = (respond: (call: Recorded) => Response) => {
  const { calls, fetch } = recorder(respond);
  return { calls, identity: createApiIdentity({ apiOrigin: "http://api.invalid/", fetch }) };
};

describe("the calls it makes", () => {
  it("registers with only the keys the API accepts", async () => {
    const { calls, identity } = client(() => json({ registered: true }, 201));
    await identity.register({
      email: "dev@codehaven.dev",
      password: "a perfectly ordinary passphrase",
      displayName: "Ada Lovelace",
    });

    assert.equal(calls[0]?.url, "http://api.invalid/v1/auth/register");
    assert.equal(calls[0]?.method, "POST");
    assert.deepEqual(calls[0]?.body, {
      email: "dev@codehaven.dev",
      password: "a perfectly ordinary passphrase",
      displayName: "Ada Lovelace",
    });
    // No bearer: registration has no session to carry, and a stray header here
    // would be a credential sent to a route that does not want one.
    assert.equal(calls[0]?.authorization, null);
  });

  it("sends a verification code under the field name the API reads", async () => {
    const { calls, identity } = client(() => json(SESSION_BODY));
    await identity.verifyEmail({ email: "dev@codehaven.dev", code: "123456" });

    assert.deepEqual(calls[0]?.body, { email: "dev@codehaven.dev", code: "123456" });
  });

  it("reads the expiry as an instant, not as a duration", async () => {
    const { identity } = client(() => json(SESSION_BODY));
    const session = await identity.verifyEmail({ email: "dev@codehaven.dev", code: "123456" });
    assert.equal(session.expiresAt, Date.parse("2026-01-01T00:15:00.000Z"));
    assert.equal(session.userId, "user-1");
  });

  it("asks for a re-send with the purpose that re-issues the sign-up code", async () => {
    const { calls, identity } = client(() => json({ requested: true }));
    await identity.resendVerification("dev@codehaven.dev");

    assert.equal(calls[0]?.url, "http://api.invalid/v1/auth/otp/request");
    assert.deepEqual(calls[0]?.body, { email: "dev@codehaven.dev", purpose: "email_verification" });
  });

  it("authenticates /v1/me with the access token", async () => {
    const { calls, identity } = client(() => json({ userId: "user-1" }));
    const userId = await identity.me("access-1");

    assert.equal(userId, "user-1");
    assert.equal(calls[0]?.url, "http://api.invalid/v1/me");
    assert.equal(calls[0]?.method, "GET");
    assert.equal(calls[0]?.authorization, "Bearer access-1");
  });
});

describe("what a refusal becomes", () => {
  it("turns the API's flat unauthorized into a sentence about the code", async () => {
    const { identity } = client(() =>
      json({ code: "unauthorized", message: "authentication is required" }, 401),
    );

    await assert.rejects(
      identity.verifyEmail({ email: "dev@codehaven.dev", code: "000000" }),
      (error: unknown) => {
        assert.ok(error instanceof IdentityError);
        assert.equal(error.status, 401);
        assert.equal(error.code, "invalid_code");
        assert.equal(error.message.includes("expired"), true);
        return true;
      },
    );
  });

  it("turns it into a different sentence for a sign-in", async () => {
    const { identity } = client(() =>
      json({ code: "unauthorized", message: "authentication is required" }, 401),
    );

    await assert.rejects(
      identity.signIn({ email: "dev@codehaven.dev", password: "wrong" }),
      (error: unknown) => {
        assert.ok(error instanceof IdentityError);
        assert.equal(error.code, "invalid_credentials");
        // The API's own words are never shown: "authentication is required" tells
        // a person nothing about the password they just mistyped.
        assert.equal(error.message.includes("authentication is required"), false);
        return true;
      },
    );
  });

  it("reports a refused refresh as no session rather than as an error", async () => {
    const { identity } = client(() =>
      json({ code: "unauthorized", message: "authentication is required" }, 401),
    );
    assert.equal(await identity.refresh("stale"), null);
  });

  it("reports a refused token to /v1/me as no account", async () => {
    const { identity } = client(() =>
      json({ code: "unauthorized", message: "authentication is required" }, 401),
    );
    assert.equal(await identity.me("stale"), null);
  });

  it("keeps a rate limit a rate limit", async () => {
    const { identity } = client(() => json({ code: "rate_limited", message: "too many" }, 429));

    await assert.rejects(
      identity.signIn({ email: "dev@codehaven.dev", password: "wrong" }),
      (error: unknown) => {
        assert.ok(error instanceof IdentityError);
        assert.equal(error.status, 429);
        return true;
      },
    );
  });

  it("reports an unwired identity surface as unavailable, not as a client error", async () => {
    // 501 is the API's status for "I know this route and cannot serve it". A
    // browser cannot act on that, and 401 would read as a wrong password.
    const { identity } = client(() =>
      json({ code: "unsupported", message: "accounts are not available on this server" }, 501),
    );

    await assert.rejects(
      identity.signIn({ email: "dev@codehaven.dev", password: "a perfectly ordinary passphrase" }),
      (error: unknown) => {
        assert.ok(error instanceof IdentityError);
        assert.equal(error.status, 503);
        return true;
      },
    );
  });

  it("does not blame the person for a network failure", async () => {
    const identity = createApiIdentity({
      apiOrigin: "http://api.invalid",
      fetch: async () => {
        throw new Error("ECONNREFUSED");
      },
    });

    await assert.rejects(identity.signIn({ email: "a@b.c", password: "x" }), (error: unknown) => {
      assert.ok(error instanceof IdentityError);
      assert.equal(error.status, 503);
      assert.equal(error.code, "identity_unreachable");
      return true;
    });
  });

  it("refuses an incomplete session instead of minting a half one", async () => {
    const { identity } = client(() => json({ ...SESSION_BODY, accessToken: "" }));

    await assert.rejects(
      identity.verifyEmail({ email: "dev@codehaven.dev", code: "123456" }),
      (error: unknown) => {
        assert.ok(error instanceof IdentityError);
        assert.equal(error.code, "malformed_identity");
        return true;
      },
    );
  });
});

describe("the federated bridge", () => {
  const FEDERATION_KEY = "the-shared-key-0123456789abcdefghij";

  const federating = (respond: (call: Recorded) => Response) => {
    const { calls, fetch } = recorder(respond);
    return {
      calls,
      identity: createApiIdentity({
        apiOrigin: "http://api.invalid",
        federationKey: FEDERATION_KEY,
        fetch,
      }),
    };
  };

  it("presents the key as the bearer and sends the address and the provider", async () => {
    const { calls, identity } = federating(() => json(SESSION_BODY));

    const session = await identity.federate({ email: "dev@codehaven.dev", provider: "github" });

    assert.equal(calls[0]?.url, "http://api.invalid/v1/auth/federated");
    assert.equal(calls[0]?.method, "POST");
    // The peer's key, not a user token: this route has no user to be.
    assert.equal(calls[0]?.authorization, `Bearer ${FEDERATION_KEY}`);
    // No Supabase token, no provider id, no display name. The address is the
    // whole assertion.
    assert.deepEqual(calls[0]?.body, { email: "dev@codehaven.dev", provider: "github" });
    assert.equal(session.userId, "user-1");
  });

  it("says the address already has a password, in words a person can act on", async () => {
    const { identity } = federating(() =>
      json(
        { code: "conflict", message: "this address already has a password; sign in with it" },
        409,
      ),
    );

    await assert.rejects(
      identity.federate({ email: "dev@codehaven.dev", provider: "github" }),
      (error: unknown) => {
        assert.ok(error instanceof IdentityError);
        assert.equal(error.status, 409);
        assert.equal(error.code, "credential_exists");
        // The API's message names the rule; the page needs the next step.
        assert.equal(
          error.message,
          "That address already has a password. Sign in with it instead.",
        );
        return true;
      },
    );
  });

  it("refuses before opening a socket when the deployment has no key", async () => {
    let reached = false;
    const identity = createApiIdentity({
      apiOrigin: "http://api.invalid",
      fetch: async () => {
        reached = true;
        return json(SESSION_BODY);
      },
    });

    await assert.rejects(
      identity.federate({ email: "dev@codehaven.dev", provider: "github" }),
      (error: unknown) => {
        assert.ok(error instanceof IdentityError);
        assert.equal(error.status, 503);
        assert.equal(error.code, "federation_unavailable");
        return true;
      },
    );
    // No request was made: a call that cannot succeed must not be sent.
    assert.equal(reached, false);
  });

  it("reports a server that cannot federate as unavailable, not as a refused sign-in", async () => {
    const { identity } = federating(() =>
      json(
        { code: "unsupported", message: "federated sign-in is not available on this server" },
        501,
      ),
    );

    await assert.rejects(
      identity.federate({ email: "dev@codehaven.dev", provider: "github" }),
      (error: unknown) => {
        assert.ok(error instanceof IdentityError);
        assert.equal(error.status, 503);
        assert.equal(error.code, "federation_unavailable");
        return true;
      },
    );
  });
});
