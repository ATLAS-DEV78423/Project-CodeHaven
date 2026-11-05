import { afterEach, describe, expect, it } from "vitest";
import {
  changeMemberRole,
  decideMemory,
  markNotificationRead,
  readAccount,
  readMembers,
  readNotifications,
  readWorkspaceMemories,
  resolveWorkspace,
  updateAccount,
  type Me,
  type MemoryRecord,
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

/**
 * The memory review queue and the notification list, on the wire.
 *
 * The shape below is the API's own `memoryDto` / `notificationDto` projection
 * (`apps/api/src/server.ts`), not a client invention: `memoryId` rather than
 * `id`, `confidence` as a number rather than a string, and `readAt: null` for
 * unread. A page that reads a field the route does not send shows `undefined`
 * and looks like a UI bug, so the field names are pinned here.
 */
const PROPOSAL: MemoryRecord = {
  memoryId: "6f2a4c31-9d5b-4e7a-8c10-2b3d4e5f6a7b",
  scope: "workspace_shared",
  kind: "constraint",
  statement: "This workspace installs with pnpm; npm is not run against the lockfile.",
  status: "proposed",
  confidence: 0.91,
  author: { actorId: "agent-1", kind: "agent", ownerUserId: "u-2" },
  proposedBy: { actorId: "agent-1", kind: "agent", ownerUserId: "u-2" },
  sourceRefs: [],
  anchors: [{ kind: "file", path: "pnpm-workspace.yaml", contentHash: "sha256:aaaa" }],
  createdAt: "2026-11-05T09:00:00.000Z",
  updatedAt: "2026-11-05T09:00:00.000Z",
};

describe("the memory review routes", () => {
  it("lists the workspace's memories, with the session filter when there is one", async () => {
    const calls = stubFetch(() => ({ status: 200, body: { memories: [PROPOSAL] } }));

    const answer = await readWorkspaceMemories("w-1");

    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/memory");
    expect(answer.memories[0]?.statement).toBe(PROPOSAL.statement);

    await readWorkspaceMemories("w-1", "s-9");
    expect(calls[1]?.url).toBe("/bff/api/workspaces/w-1/memory?sessionId=s-9");
  });

  it("sends the exact body the route parses, and names where the decision came from", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({ status: 200, body: { ...PROPOSAL, status: "approved" } }));

    const settled = await decideMemory("w-1", PROPOSAL.memoryId, "approve");

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe(`/bff/api/workspaces/w-1/memory/${PROPOSAL.memoryId}/decision`);
    // `reasonCode` is required and must be a code, not prose: the route refuses a
    // body without it, and the event that records the decision caps it at 128
    // characters and screens it for credentials.
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
      decision: "approve",
      reasonCode: "review_queue_approve",
    });
    // The status the server answered, never the one the person clicked.
    expect(settled.status).toBe("approved");
  });

  it("attaches the CSRF header, because the BFF refuses a decision without it", async () => {
    withCsrfCookie("abc123");
    const calls = stubFetch(() => ({ status: 200, body: { ...PROPOSAL, status: "rejected" } }));

    await decideMemory("w-1", PROPOSAL.memoryId, "reject");

    expect(calls[0]?.headers["x-csrf-token"]).toBe("abc123");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toMatchObject({ decision: "reject" });
  });

  it("keeps the server's refusal, at the status it arrived", async () => {
    // Approving a shared memory is owner-only. An editor's click must come back
    // as a refusal the page can show, not as a row that looks approved.
    withCsrfCookie();
    stubFetch(() => ({
      status: 403,
      body: { code: "forbidden", message: "the actor is not allowed to perform this action" },
    }));

    const error = await decideMemory("w-1", PROPOSAL.memoryId, "approve").catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(SessionError);
    expect((error as SessionError).status).toBe(403);
    expect((error as SessionError).code).toBe("forbidden");
  });
});

describe("the notification routes", () => {
  const ROW = {
    notificationId: "n-1",
    workspaceId: "w-1",
    recipientId: "u-1",
    kind: "memory.review",
    eventId: "e-1",
    subjectId: PROPOSAL.memoryId,
    createdAt: "2026-11-05T09:00:00.000Z",
    readAt: null,
  };

  it("lists the rows addressed to this person", async () => {
    const calls = stubFetch(() => ({ status: 200, body: { notifications: [ROW] } }));

    const answer = await readNotifications("w-1");

    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/notifications");
    expect(answer.notifications[0]?.readAt).toBeNull();
  });

  it("acks with POST to the row's own path and returns the row the server marked", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({
      status: 200,
      body: { notification: { ...ROW, readAt: "2026-11-05T10:00:00.000Z" } },
    }));

    const answer = await markNotificationRead("w-1", "n-1");

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/notifications/n-1/read");
    expect(calls[0]?.headers["x-csrf-token"]).toBe("csrf-token-value");
    // The ack's time is the server's, so a row cannot look read on one screen and
    // unread on another.
    expect(answer.readAt).toBe("2026-11-05T10:00:00.000Z");
  });

  it("reports a row that is gone as a refusal, not as a silent success", async () => {
    withCsrfCookie();
    stubFetch(() => ({ status: 404, body: { code: "not_found", message: "the requested resource is not available" } }));

    const error = await markNotificationRead("w-1", "n-gone").catch((reason: unknown) => reason);

    expect((error as SessionError).code).toBe("not_found");
  });
});
