import { afterEach, describe, expect, it } from "vitest";
import {
  changeMemberRole,
  readAccount,
  readMembers,
  resolveWorkspace,
  updateAccount,
  type Me,
} from "../../src/lib/api.ts";
import { SessionError } from "../../src/lib/http.ts";

/**
 * The client's contract with the API, asserted on the wire.
 *
 * These are the claims a page cannot make: which path, which method, which
 * body, and whether the CSRF header travelled. A page test renders a string; a
 * test here is the only place that can say "PATCH went to `/bff/api/account`",
 * and that is exactly the thing that breaks silently — a wrong method answers
 * 404 and a wrong body answers 400, both of which look like a UI bug.
 */

interface Call {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | undefined;
}

type Answer = { readonly status: number; readonly body?: unknown };

const stubFetch = (answer: (call: Call) => Answer): Call[] => {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const call: Call = {
      url: String(input),
      method: init.method ?? "GET",
      headers: (init.headers ?? {}) as Record<string, string>,
      body: init.body === undefined ? undefined : String(init.body),
    };
    calls.push(call);
    const result = answer(call);
    return new Response(result.body === undefined ? null : JSON.stringify(result.body), {
      status: result.status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return calls;
};

/**
 * A page with a readable CSRF cookie.
 *
 * Without one, `send` asks for it first and the recorded calls would include
 * that round trip; a browser that has loaded the app always has the cookie,
 * because the first `GET /bff/auth/session` sets it.
 */
const withCsrfCookie = (token = "csrf-token-value"): void => {
  (globalThis as { document?: unknown }).document = { cookie: `ch_csrf=${token}` };
};

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
  delete (globalThis as { document?: unknown }).document;
});

describe("the account routes", () => {
  it("reads the profile from GET /bff/api/account", async () => {
    const calls = stubFetch(() => ({
      status: 200,
      body: { userId: "u-1", email: "ada@acme.dev", displayName: "Ada", emailVerified: true },
    }));

    const account = await readAccount();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.url).toBe("/bff/api/account");
    expect(account.displayName).toBe("Ada");
  });

  it("saves with PATCH and the exact body the route parses", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({ status: 200, body: { userId: "u-1", displayName: "Ada L." } }));

    await updateAccount("Ada L.");

    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("PATCH");
    expect(calls[0]?.url).toBe("/bff/api/account");
    expect(calls[0]?.body).toBe(JSON.stringify({ displayName: "Ada L." }));
  });

  it("attaches the CSRF header, because the BFF refuses a write without it", async () => {
    withCsrfCookie("abc123");
    const calls = stubFetch(() => ({ status: 200, body: { userId: "u-1", displayName: "Ada" } }));

    await updateAccount("Ada");

    expect(calls[0]?.headers["x-csrf-token"]).toBe("abc123");
  });

  it("asks for a CSRF cookie before a write when the page has none", async () => {
    // No `document.cookie` at all: the first write must not travel bare.
    const calls = stubFetch((call) =>
      call.url === "/bff/auth/session"
        ? { status: 401, body: { code: "no_session" } }
        : { status: 200, body: { userId: "u-1", displayName: "Ada" } },
    );

    await updateAccount("Ada");

    expect(calls.map((call) => call.url)).toEqual(["/bff/auth/session", "/bff/api/account"]);
  });

  it("turns a refusal into a sentence, keeping the code", async () => {
    withCsrfCookie();
    stubFetch(() => ({ status: 403, body: { code: "forbidden", message: "not a member" } }));

    const error = await updateAccount("Ada").catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(SessionError);
    expect((error as SessionError).status).toBe(403);
    expect((error as SessionError).code).toBe("forbidden");
    // The page prints the app's sentence, not the API's terse one.
    expect((error as SessionError).message).toMatch(/role does not allow/);
  });
});

describe("the roster and role routes", () => {
  it("reads the roster for the workspace in the path", async () => {
    const calls = stubFetch(() => ({ status: 200, body: { workspaceId: "w-1", members: [] } }));

    await readMembers("w-1");

    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/members");
  });

  it("changes a role with POST to the member's own path", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({
      status: 200,
      body: { workspaceId: "w-1", userId: "u-2", role: "viewer" },
    }));

    const answer = await changeMemberRole("w-1", "u-2", "viewer");

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/members/u-2/role");
    expect(calls[0]?.body).toBe(JSON.stringify({ role: "viewer" }));
    // The answer, not the argument, is what the page shows.
    expect(answer.role).toBe("viewer");
  });
});

describe("resolving which workspace a page is looking at", () => {
  const me = (over: Partial<Me> = {}): Me => ({
    userId: "u-1",
    workspaceId: "w-1",
    workspaces: [{ workspaceId: "w-1", name: "acme-api", role: "owner" }],
    ...over,
  });

  it("uses the session's workspace without selecting anything", async () => {
    const calls = stubFetch(() => ({ status: 200, body: me() }));

    const active = await resolveWorkspace();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("/bff/api/me");
    expect(active).toEqual({ workspaceId: "w-1", name: "acme-api", role: "owner", userId: "u-1" });
  });

  it("binds an unattached session to its first membership", async () => {
    withCsrfCookie();
    const calls = stubFetch((call) =>
      call.url === "/bff/api/me"
        ? { status: 200, body: me({ workspaceId: null }) }
        : { status: 200, body: { workspaceId: "w-1", role: "editor" } },
    );

    const active = await resolveWorkspace();

    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      "GET /bff/api/me",
      "POST /bff/api/workspaces/w-1/select",
    ]);
    // The role comes from the select answer, which re-read the membership.
    expect(active?.role).toBe("editor");
  });

  it("reports no workspace when the session points at a membership that is gone", async () => {
    stubFetch(() => ({ status: 200, body: me({ workspaces: [] }) }));

    // The device still names `w-1`; the roster read would answer 403, so this is
    // "no workspace", not an error the page has to explain.
    expect(await resolveWorkspace()).toBeNull();
  });

  it("reports no workspace when there is no membership to pick", async () => {
    stubFetch(() => ({ status: 200, body: me({ workspaceId: null, workspaces: [] }) }));

    expect(await resolveWorkspace()).toBeNull();
  });
});
