import { afterEach, describe, expect, it } from "vitest";
import {
  applySnapshot,
  changeMemberRole,
  createInvitation,
  createLane,
  createSession,
  createWorkspace,
  decideMemory,
  endSession,
  listSnapshots,
  markNotificationRead,
  readAccount,
  readActivity,
  readInvitations,
  readLaneEvents,
  readLanes,
  readMembers,
  readNotifications,
  readPlan,
  readPresence,
  readRepository,
  readSession,
  readSessions,
  readWorkspaceMemories,
  readWorkspaces,
  regenerateInvitation,
  resolveSnapshot,
  resolveWorkspace,
  reviewSnapshot,
  revokeInvitation,
  selectWorkspace,
  setLaneStatus,
  updateAccount,
  updateRepository,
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

/**
 * The session, lane, plan, snapshot, invitation, activity and presence reads.
 *
 * Every fixture below is the route's own projection — `laneDto`, `planStepDto`,
 * `snapshotMetadataSchema`, `invitationSummary`, `activityEventDto`,
 * `presenceDto` — with the nullable and omitted keys the DTO really sends:
 * `reviewedBy: null`, no `revokedAt`, no `sessionId` on a bare heartbeat.
 */
const SESSION_VIEW = {
  session: {
    sessionId: "s-1",
    workspaceId: "w-1",
    goal: "Ship the lane manifest",
    baseCommit: "a".repeat(40),
    state: "active",
    createdBy: "u-1",
    createdAt: "2026-11-05T09:00:00.000Z",
  },
  participants: [
    {
      userId: "u-1",
      role: "owner",
      joinedAt: "2026-11-05T09:00:00.000Z",
    },
  ],
};

const LANE = {
  laneId: "l-1",
  sessionId: "s-1",
  actorId: "u-1",
  providerId: "opencode",
  capabilities: {
    structuredEvents: true,
    approvals: true,
    cancellation: true,
    resume: false,
    hooks: false,
    modelSelection: true,
    transcriptExport: false,
    localOnly: true,
    memoryContext: true,
    structuredMemoryProposals: false,
  },
  agentStatus: "working",
  coordinationState: "active",
  joinedAt: "2026-11-05T09:00:00.000Z",
};

const SNAPSHOT = {
  snapshotId: "sn-1",
  workspaceId: "w-1",
  sessionId: "s-1",
  laneId: "l-1",
  baseCommit: "a".repeat(40),
  commit: "b".repeat(40),
  tree: "c".repeat(40),
  ref: "refs/heads/lane/l-1",
  authorId: "u-1",
  deviceId: "d-1",
  idempotencyKey: "snap-key-1",
  createdAt: "2026-11-05T09:00:00.000Z",
  state: "published",
  reviewedBy: null,
  appliedLaneId: null,
  appliedResult: null,
  resolvedAt: null,
};

describe("the workspace, repository and session routes", () => {
  it("lists the caller's live memberships from GET /bff/api/workspaces", async () => {
    const calls = stubFetch(() => ({
      status: 200,
      body: { workspaces: [{ workspaceId: "w-1", name: "acme-api", role: "editor" }] },
    }));

    const answer = await readWorkspaces();

    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.url).toBe("/bff/api/workspaces");
    expect(answer.workspaces[0]?.role).toBe("editor");
  });

  it("selects with POST and an empty body, and shows the role the server answered", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({ status: 200, body: { workspaceId: "w-1", role: "viewer" } }));

    const answer = await selectWorkspace("w-1");

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/select");
    expect(calls[0]?.body).toBe("{}");
    expect(answer.role).toBe("viewer");
  });

  it("creates a workspace with the name the route parses", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({ status: 201, body: { workspaceId: "w-2", name: "new", role: "owner" } }));

    const answer = await createWorkspace("new");

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/workspaces");
    expect(calls[0]?.body).toBe(JSON.stringify({ name: "new" }));
    expect(answer.workspaceId).toBe("w-2");
  });

  it("reports an unlinked repository as null, not as a missing field", async () => {
    const calls = stubFetch(() => ({ status: 200, body: { repository: null } }));

    const answer = await readRepository("w-1");

    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/repository");
    expect(answer.repository).toBeNull();
  });

  it("confirms a repository with the exact body the route parses, replace included", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({
      status: 200,
      body: {
        repository: {
          remoteUrl: "github.com/acme/api",
          defaultBranch: "main",
          confirmedHead: "d".repeat(40),
        },
      },
    }));

    const body = {
      remoteUrl: "github.com/acme/api",
      defaultBranch: "main",
      headCommit: "d".repeat(40),
      replace: true,
    };
    const answer = await updateRepository("w-1", body);

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/repository");
    expect(calls[0]?.body).toBe(JSON.stringify(body));
    expect(answer.repository.confirmedHead).toBe("d".repeat(40));
  });

  it("lists sessions for the workspace in the path", async () => {
    const calls = stubFetch(() => ({ status: 200, body: { sessions: [SESSION_VIEW.session] } }));

    const answer = await readSessions("w-1");

    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/sessions");
    expect(answer.sessions[0]?.sessionId).toBe("s-1");
  });

  it("reads one session with its seats, and keeps an unremoved seat's missing removedAt", async () => {
    const calls = stubFetch(() => ({ status: 200, body: SESSION_VIEW }));

    const answer = await readSession("w-1", "s-1");

    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/sessions/s-1");
    expect(answer.session.state).toBe("active");
    expect(answer.participants[0]?.userId).toBe("u-1");
    // The DTO omits `removedAt` while the seat is held; it is not null.
    expect(answer.participants[0]?.removedAt).toBeUndefined();
  });

  it("creates a session with the caller's id, goal and base commit", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({ status: 201, body: SESSION_VIEW }));

    const input = { sessionId: "s-1", goal: "Ship the lane manifest", baseCommit: "a".repeat(40) };
    const answer = await createSession("w-1", input);

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/sessions");
    expect(calls[0]?.body).toBe(JSON.stringify(input));
    expect(answer.session.goal).toBe("Ship the lane manifest");
  });

  it("ends a session with POST and an empty body, returning the server's close time", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({
      status: 200,
      body: {
        ...SESSION_VIEW,
        session: { ...SESSION_VIEW.session, state: "completed", closedAt: "2026-11-05T10:00:00.000Z" },
      },
    }));

    const answer = await endSession("w-1", "s-1");

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/sessions/s-1/end");
    expect(calls[0]?.body).toBe("{}");
    expect(answer.session.closedAt).toBe("2026-11-05T10:00:00.000Z");
  });
});

describe("the lane routes", () => {
  it("lists lanes under the session in the path", async () => {
    const calls = stubFetch(() => ({ status: 200, body: { lanes: [LANE] } }));

    const answer = await readLanes("w-1", "s-1");

    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/sessions/s-1/lanes");
    // The two states are separate fields, not one merged number.
    expect(answer.lanes[0]?.agentStatus).toBe("working");
    expect(answer.lanes[0]?.coordinationState).toBe("active");
  });

  it("joins a lane with the exact body the route parses", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({ status: 201, body: LANE }));

    const body = { laneId: "l-1", providerId: "opencode" as const, capabilities: LANE.capabilities };
    const answer = await createLane("w-1", "s-1", body);

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/sessions/s-1/lanes");
    expect(calls[0]?.body).toBe(JSON.stringify(body));
    expect(answer.laneId).toBe("l-1");
  });

  it("replays a lane page and shows the server's caughtUp answer", async () => {
    const calls = stubFetch(() => ({
      status: 200,
      body: {
        events: [
          {
            eventId: "e-1",
            runId: "r-1",
            runSequence: 1,
            laneSequence: 4,
            type: "status_changed",
            agentState: "running",
            occurredAt: "2026-11-05T09:00:00.000Z",
            recordedAt: "2026-11-05T09:00:01.000Z",
            detail: "started",
          },
        ],
        nextCursor: 4,
        latest: 4,
        caughtUp: true,
      },
    }));

    const answer = await readLaneEvents("w-1", "s-1", "l-1");

    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/sessions/s-1/lanes/l-1/events");
    expect(answer.events[0]?.laneSequence).toBe(4);
    expect(answer.caughtUp).toBe(true);
  });

  it("appends the requested lane event cursor and limit", async () => {
    const calls = stubFetch(() => ({
      status: 200,
      body: { events: [], nextCursor: 12, latest: 12, caughtUp: true },
    }));

    await readLaneEvents("w-1", "s-1", "l-1", { after: 12, limit: 500 });

    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/sessions/s-1/lanes/l-1/events?after=12&limit=500");
  });

  it("reports a lane status with the closed set the registry accepts", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({ status: 200, body: { ...LANE, agentStatus: "waiting" } }));

    const answer = await setLaneStatus("w-1", "s-1", "l-1", "waiting");

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/sessions/s-1/lanes/l-1/status");
    expect(calls[0]?.body).toBe(JSON.stringify({ status: "waiting" }));
    expect(answer.agentStatus).toBe("waiting");
  });
});

describe("the plan and snapshot routes", () => {
  it("reads the plan's steps and edges", async () => {
    const calls = stubFetch(() => ({
      status: 200,
      body: {
        steps: [
          {
            stepId: "p-1",
            sessionId: "s-1",
            ordinal: 1,
            title: "Write the test",
            state: "in_progress",
            version: 2,
            createdBy: "u-1",
            createdAt: "2026-11-05T09:00:00.000Z",
            updatedAt: "2026-11-05T09:05:00.000Z",
          },
        ],
        dependencies: [
          { stepId: "p-2", dependsOnStepId: "p-1", createdAt: "2026-11-05T09:06:00.000Z" },
        ],
      },
    }));

    const answer = await readPlan("w-1", "s-1");

    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/sessions/s-1/plan");
    expect(answer.steps[0]?.version).toBe(2);
    expect(answer.dependencies[0]?.dependsOnStepId).toBe("p-1");
  });

  it("lists a lane's snapshots and keeps the required-null evidence fields", async () => {
    const calls = stubFetch(() => ({ status: 200, body: { snapshots: [SNAPSHOT] } }));

    const answer = await listSnapshots("w-1", "s-1", "l-1");

    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/sessions/s-1/lanes/l-1/snapshots");
    // Required-nullable, not optional: the server always answers these keys.
    expect(answer.snapshots[0]?.reviewedBy).toBeNull();
    expect(answer.snapshots[0]?.state).toBe("published");
  });

  it("reviews a snapshot with an empty body and returns the unwrapped row", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({
      status: 200,
      body: { snapshot: { ...SNAPSHOT, state: "reviewed", reviewedBy: "u-1" } },
    }));

    const answer = await reviewSnapshot("w-1", "s-1", "l-1", "sn-1");

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/sessions/s-1/lanes/l-1/snapshots/sn-1/review");
    expect(calls[0]?.body).toBe("{}");
    expect(answer.reviewedBy).toBe("u-1");
  });

  it("records an apply with the target lane, result code and paths", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({
      status: 200,
      body: {
        snapshot: { ...SNAPSHOT, state: "conflicted", appliedLaneId: "l-2", appliedResult: "conflicted" },
      },
    }));

    const body = { targetLaneId: "l-2", resultCode: "conflicted" as const, conflictedPaths: ["src/index.ts"] };
    const answer = await applySnapshot("w-1", "s-1", "l-1", "sn-1", body);

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/sessions/s-1/lanes/l-1/snapshots/sn-1/apply");
    expect(calls[0]?.body).toBe(JSON.stringify(body));
    expect(answer.appliedLaneId).toBe("l-2");
    expect(answer.appliedResult).toBe("conflicted");
  });

  it("resolves a conflict with only the target lane in the body", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({
      status: 200,
      body: { snapshot: { ...SNAPSHOT, resolvedAt: "2026-11-05T10:00:00.000Z" } },
    }));

    const answer = await resolveSnapshot("w-1", "s-1", "l-1", "sn-1", { targetLaneId: "l-2" });

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/sessions/s-1/lanes/l-1/snapshots/sn-1/resolve");
    expect(calls[0]?.body).toBe(JSON.stringify({ targetLaneId: "l-2" }));
    expect(answer.resolvedAt).toBe("2026-11-05T10:00:00.000Z");
  });

  it("reports a conflict on an apply as a refusal, not as a settled row", async () => {
    withCsrfCookie();
    stubFetch(() => ({
      status: 409,
      body: { code: "conflict", message: "the snapshot has already been applied" },
    }));

    const error = await applySnapshot("w-1", "s-1", "l-1", "sn-1", {
      targetLaneId: "l-2",
      resultCode: "ok",
      conflictedPaths: [],
    }).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(SessionError);
    expect((error as SessionError).status).toBe(409);
    expect((error as SessionError).code).toBe("conflict");
  });
});

describe("the invitation, activity and presence routes", () => {
  const INVITATION = {
    invitationId: "i-1",
    createdBy: "u-1",
    role: "viewer",
    expiresAt: "2026-11-12T09:00:00.000Z",
    maxUses: 1,
    useCount: 0,
  };

  it("lists invitations without a token and without unset transitions", async () => {
    const calls = stubFetch(() => ({ status: 200, body: { invitations: [INVITATION] } }));

    const answer = await readInvitations();

    expect(calls[0]?.url).toBe("/bff/api/invitations");
    // `revokedAt` is omitted until it happens, not null.
    expect(answer.invitations[0]?.revokedAt).toBeUndefined();
    expect(answer.invitations[0]?.useCount).toBe(0);
  });

  it("mints an invitation with the body the route parses and shows the one-time token", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({
      status: 201,
      body: { invitationId: "i-1", token: "one-time-token", role: "viewer", expiresAt: "2026-11-12T09:00:00.000Z", maxUses: 1 },
    }));

    const input = { role: "viewer" as const, expiresAt: "2026-11-12T09:00:00.000Z", maxUses: 1 };
    const answer = await createInvitation(input);

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/invitations");
    expect(calls[0]?.body).toBe(JSON.stringify(input));
    expect(answer.token).toBe("one-time-token");
  });

  it("revokes an invitation with POST to its own path", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({ status: 200, body: { revoked: true } }));

    const answer = await revokeInvitation("i-1");

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/invitations/i-1/revoke");
    expect(calls[0]?.body).toBe("{}");
    expect(answer.revoked).toBe(true);
  });

  it("regenerates an invitation and returns the replacement token", async () => {
    withCsrfCookie();
    const calls = stubFetch(() => ({
      status: 201,
      body: { invitationId: "i-1", token: "second-token", role: "viewer", expiresAt: "2026-11-12T09:00:00.000Z", maxUses: 1 },
    }));

    const answer = await regenerateInvitation("i-1");

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/bff/api/invitations/i-1/regenerate");
    expect(calls[0]?.body).toBe("{}");
    expect(answer.token).toBe("second-token");
  });

  it("reads the activity log with the server's cursor answer", async () => {
    const calls = stubFetch(() => ({
      status: 200,
      body: {
        events: [
          {
            eventId: "e-1",
            actorId: "u-1",
            type: "session.created",
            schemaVersion: 1,
            workspaceSequence: 7,
            payload: { sessionId: "s-1" },
            occurredAt: "2026-11-05T09:00:00.000Z",
            recordedAt: "2026-11-05T09:00:01.000Z",
            sessionId: "s-1",
            sessionSequence: 1,
          },
        ],
        nextCursor: 7,
        latest: 7,
        caughtUp: true,
      },
    }));

    const answer = await readActivity("w-1");

    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/activity");
    expect(answer.events[0]?.workspaceSequence).toBe(7);
    expect(answer.events[0]?.sessionSequence).toBe(1);
    expect(answer.caughtUp).toBe(true);
  });

  it("reads presence and keeps an omitted sessionId and path omitted", async () => {
    const calls = stubFetch(() => ({
      status: 200,
      body: {
        presence: [
          {
            userId: "u-1",
            seenAt: "2026-11-05T09:00:00.000Z",
            expiresAt: "2026-11-05T09:00:30.000Z",
          },
        ],
      },
    }));

    const answer = await readPresence("w-1");

    expect(calls[0]?.url).toBe("/bff/api/workspaces/w-1/presence");
    expect(answer.presence[0]?.userId).toBe("u-1");
    // A bare heartbeat names neither a session nor a file, and the DTO omits both.
    expect(answer.presence[0]?.sessionId).toBeUndefined();
    expect(answer.presence[0]?.path).toBeUndefined();
  });

  it("turns a refused read into the same SessionError the writes throw", async () => {
    stubFetch(() => ({ status: 403, body: { code: "forbidden", message: "not a member" } }));

    const error = await readPlan("w-1", "s-1").catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(SessionError);
    expect((error as SessionError).status).toBe(403);
    expect((error as SessionError).code).toBe("forbidden");
    expect((error as SessionError).message).toMatch(/role does not allow/);
  });
});
