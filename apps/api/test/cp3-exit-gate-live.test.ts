// The fixture-session seam is gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS; this suite opts in explicitly, like every
// other route suite, so the gate is proven to exist by nothing else setting it.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import path from "node:path";
import test, { after, before, type TestContext } from "node:test";
import type { LaneId, PlanStepId, SessionId, UserId, WorkspaceId } from "@codehaven/contracts";
import { Pool, type PoolClient } from "pg";
import { applyMigrations } from "../../../packages/db/src/index.ts";
import { createPostgresPorts } from "../src/adapters/postgres.ts";
import { createApiServer } from "../src/server.ts";

/**
 * CP3's exit gate, as far as it can be closed — over HTTP, against a database,
 * across two processes.
 *
 * WHAT THIS FILE IS FOR
 *
 * Every clause of the gate already had a test, but the two halves had never met:
 * the routes were proven over memory ports, and the adapters were proven by
 * calling them directly. Nothing in this repository had ever served an HTTP
 * request from PostgreSQL. This file starts two real servers, each with its own
 * pool and its own adapter set, over one database, and drives them with two
 * bearer tokens and a live SSE subscription.
 *
 * Two servers rather than one because "two clients" is the gate's subject, and
 * two clients of one in-process server still share a process. Two pools over one
 * database is what two processes against one database look like from the
 * database's side, which is the side that matters.
 *
 * WHAT THIS FILE DOES NOT CLAIM
 *
 * The gate has six criteria and three of them are not implemented anywhere in
 * this repository — comments, presence, and Mission Control are CP3.4 and CP3.5.
 * No test here pretends otherwise; `docs/evidence/2026-10-24-cp3-exit-gate.md`
 * lists which criteria are met and which are blocked on work that does not
 * exist yet.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = !DATABASE_URL && "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../packages/db/migrations");

/** One key for both processes: a ticket minted by one must verify at the other. */
const REALTIME_SECRET = "cp3-exit-gate-secret";

const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";

/**
 * The recheck interval IS the gate's "configured short refresh boundary".
 *
 * 80 ms is a test's scale, not a deployment's (the default is 5 s). What the
 * assertion is about is the ordering — revoked frame, then closed socket, both
 * far inside the two-minute ticket lifetime — not the wall-clock value.
 */
const STREAM_CONFIG = { pollMs: 40, recheckMs: 80, heartbeatMs: 5_000 };

const CAPABILITIES = {
  structuredEvents: true,
  approvals: false,
  cancellation: true,
  resume: true,
  hooks: false,
  modelSelection: true,
  transcriptExport: true,
  localOnly: true,
  memoryContext: false,
  structuredMemoryProposals: false,
};

let adminPool: Pool | undefined;
let schema: string | undefined;
const openPools: Pool[] = [];

const admin = (): Pool => {
  if (DATABASE_URL === undefined) {
    throw new Error("DATABASE_URL is not set");
  }
  return new Pool({ connectionString: DATABASE_URL });
};

const pool = (): Pool => {
  if (DATABASE_URL === undefined || schema === undefined) {
    throw new Error("the DATABASE_URL-gated setup did not run");
  }
  const created = new Pool({
    connectionString: DATABASE_URL,
    options: `-c search_path=${schema}`,
  });
  openPools.push(created);
  return created;
};

const inWorkspace = async <T>(
  database: Pool,
  workspaceId: WorkspaceId,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> => {
  const client = await database.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('codehaven.workspace_id', $1, true)", [workspaceId]);
    const result = await run(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
};

before(async () => {
  if (DATABASE_URL === undefined) {
    return;
  }
  schema = `api_cp3_gate_${randomUUID().replaceAll("-", "")}`;
  adminPool = admin();
  await adminPool.query(`create schema ${schema}`);
  await adminPool.end();
  adminPool = undefined;

  const setup = pool();
  await applyMigrations({
    migrationsDir: MIGRATIONS_DIR,
    execute: async (sql) => {
      await setup.query(sql);
    },
    readApplied: async () => {
      const result = await setup.query<{ version: string }>(
        "select version from schema_migrations order by version",
      );
      return result.rows.map((row) => row.version);
    },
  });
});

after(async () => {
  await Promise.all(openPools.map((entry) => entry.end().catch(() => undefined)));
  openPools.length = 0;
  if (schema !== undefined && DATABASE_URL !== undefined) {
    const teardown = admin();
    await teardown.query(`drop schema if exists ${schema} cascade`);
    await teardown.end();
  }
  schema = undefined;
});

// ---------------------------------------------------------------------------
// The two processes
// ---------------------------------------------------------------------------

type Process = {
  readonly baseUrl: string;
  readonly ports: ReturnType<typeof createPostgresPorts>;
  readonly close: () => Promise<void>;
};

/** One server, its own pool, its own adapters — a process, minus the boundary. */
const startProcess = async (t: TestContext): Promise<Process> => {
  const database = pool();
  const ports = createPostgresPorts({ pool: database });
  const server: Server = createApiServer({
    ports: { devices: ports.devices, memberships: ports.memberships },
    sessionPorts: ports.collaboration,
    commentPorts: ports.commentPorts,
    presencePorts: ports.presencePorts,
    realtimeSecret: REALTIME_SECRET,
    realtimeStreamConfig: STREAM_CONFIG,
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");

  const close = async (): Promise<void> => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  };
  t.after(close);

  return { baseUrl: `http://127.0.0.1:${address.port}`, ports, close };
};

type Json = { readonly status: number; readonly body: unknown };

const asObject = (value: unknown): Record<string, unknown> => {
  assert.ok(typeof value === "object" && value !== null, "the body must be an object");
  return value as Record<string, unknown>;
};

const send = async (
  url: string,
  init: {
    readonly method?: string;
    readonly body?: unknown;
    readonly token?: string;
    readonly headers?: Record<string, string>;
  },
): Promise<Json> => {
  const headers: Record<string, string> = { "content-type": "application/json", ...init.headers };
  if (init.token !== undefined) {
    headers.authorization = `Bearer ${init.token}`;
  }
  const response = await fetch(url, {
    method: init.method ?? "GET",
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  return { status: response.status, body: await response.json() };
};

const post = (url: string, body: unknown, token: string): Promise<Json> =>
  send(url, { method: "POST", body, token });

const get = (url: string, token: string): Promise<Json> => send(url, { token });

// ---------------------------------------------------------------------------
// The event stream, read the way a client reads it
// ---------------------------------------------------------------------------

type Frame = { readonly event: string; readonly id?: string; readonly data: string };

const parseFrame = (raw: string): Frame | undefined => {
  const lines = raw.split("\n").filter((line) => line.length > 0 && !line.startsWith(":"));
  if (lines.length === 0) {
    return undefined;
  }
  let event = "message";
  let id: string | undefined;
  let data = "";
  for (const line of lines) {
    if (line.startsWith("event: ")) {
      event = line.slice(7);
    } else if (line.startsWith("id: ")) {
      id = line.slice(4);
    } else if (line.startsWith("data: ")) {
      data += line.slice(6);
    }
  }
  return { event, ...(id === undefined ? {} : { id }), data };
};

type Stream = {
  readonly status: number;
  readonly contentType: string | null;
  readonly frames: readonly Frame[];
  /** The server ended the response — the socket is closed, not idle. */
  readonly ended: () => boolean;
  readonly waitFor: (
    predicate: (frames: readonly Frame[]) => boolean,
    timeoutMs?: number,
  ) => Promise<void>;
  readonly waitForEnd: (timeoutMs?: number) => Promise<void>;
  readonly close: () => void;
};

/**
 * Open an SSE connection and read it as frames.
 *
 * `fetch` + a body reader rather than `EventSource`, because `EventSource`
 * reconnects on its own: a test that wants to see the server CLOSE a socket
 * cannot use a client that silently reopens it.
 */
const openStream = async (url: string, headers?: Record<string, string>): Promise<Stream> => {
  const controller = new AbortController();
  const response = await fetch(url, {
    signal: controller.signal,
    ...(headers === undefined ? {} : { headers }),
  });
  const frames: Frame[] = [];
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let ended = false;

  const pump = (async () => {
    if (reader === undefined) {
      ended = true;
      return;
    }
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) {
          ended = true;
          return;
        }
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const frame = parseFrame(buffer.slice(0, boundary));
          buffer = buffer.slice(boundary + 2);
          if (frame !== undefined) {
            frames.push(frame);
          }
          boundary = buffer.indexOf("\n\n");
        }
      }
    } catch {
      // An aborted read is a closed stream, which is what `ended` means here.
      ended = true;
    }
  })();
  void pump;

  const waitUntil = async (predicate: () => boolean, timeoutMs: number, what: string) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (predicate()) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`timed out waiting for ${what}; frames so far: ${JSON.stringify(frames)}`);
  };

  return {
    status: response.status,
    contentType: response.headers.get("content-type"),
    frames,
    ended: () => ended,
    waitFor: (predicate, timeoutMs = 4_000) =>
      waitUntil(() => predicate(frames), timeoutMs, "a matching frame"),
    waitForEnd: (timeoutMs = 4_000) =>
      waitUntil(() => ended, timeoutMs, "the server to close the stream"),
    close: () => controller.abort(),
  };
};

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

type Workspace = {
  readonly workspaceId: WorkspaceId;
  readonly owner: UserId;
  readonly editor: UserId;
  readonly viewer: UserId;
  readonly commenter: UserId;
};

const seedWorkspace = async (): Promise<Workspace> => {
  const workspaceId = randomUUID() as WorkspaceId;
  const owner = randomUUID() as UserId;
  const editor = randomUUID() as UserId;
  const viewer = randomUUID() as UserId;
  const commenter = randomUUID() as UserId;
  const setup = pool();

  const members = [
    { userId: owner, role: "owner" },
    { userId: editor, role: "editor" },
    { userId: viewer, role: "viewer" },
    { userId: commenter, role: "commenter" },
  ] as const;

  for (const member of members) {
    await setup.query("insert into users (id, email, display_name) values ($1, $2, $3)", [
      member.userId,
      `${member.userId}@example.test`,
      "Gate User",
    ]);
  }
  await setup.query("insert into workspaces (id, name, owner_user_id) values ($1, $2, $3)", [
    workspaceId,
    "Exit Gate Workspace",
    owner,
  ]);
  await inWorkspace(setup, workspaceId, async (client) => {
    for (const member of members) {
      await client.query(
        "insert into memberships (id, workspace_id, user_id, role) values ($1, $2, $3, $4)",
        [randomUUID(), workspaceId, member.userId, member.role],
      );
    }
  });

  return { workspaceId, owner, editor, viewer, commenter };
};

/** Sign in through the real route, so the device row is a real Postgres row. */
const signIn = async (
  process: Process,
  workspaceId: WorkspaceId,
  userId: UserId,
  role: string,
): Promise<string> => {
  const result = await send(`${process.baseUrl}/v1/auth/fixture-session`, {
    method: "POST",
    body: { userId, workspaceId, role },
  });
  assert.equal(result.status, 200, "the fixture sign-in must succeed");
  const token = asObject(result.body).accessToken;
  assert.ok(typeof token === "string");
  return token;
};

const sessionsUrl = (process: Process, workspaceId: WorkspaceId): string =>
  `${process.baseUrl}/v1/workspaces/${workspaceId}/sessions`;

const activityUrl = (process: Process, workspaceId: WorkspaceId, query: string): string =>
  `${process.baseUrl}/v1/workspaces/${workspaceId}/activity?${query}`;

const eventsUrl = (process: Process, workspaceId: WorkspaceId, query: string): string =>
  `${process.baseUrl}/v1/workspaces/${workspaceId}/events?${query}`;

/** Poll until `check` is true, or fail with what was last seen. */
const pollUntil = async (
  check: () => Promise<boolean>,
  timeoutMs: number,
  what: string,
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timed out waiting for ${what}`);
};

const mintTicket = async (process: Process, token: string): Promise<string> => {
  const result = await post(`${process.baseUrl}/v1/realtime/ticket`, {}, token);
  assert.equal(result.status, 200, "a live member can mint a ticket");
  const ticket = asObject(result.body).ticket;
  assert.ok(typeof ticket === "string");
  return ticket;
};

/** One event as the coordination engine would produce it, appended by the port. */
const appendEvent = async (
  process: Process,
  workspace: Workspace,
  sessionId: SessionId,
  sessionSequence: number,
): Promise<number> => {
  const result = await process.ports.activity.append({
    outboxId: randomUUID(),
    eventId: randomUUID(),
    workspaceId: workspace.workspaceId,
    sessionId,
    actorId: workspace.owner,
    type: "plan.step.updated",
    schemaVersion: 1,
    sessionSequence,
    payload: { stepId: randomUUID(), sessionSequence },
    occurredAt: new Date().toISOString(),
  });
  assert.equal(result.status, "appended");
  if (result.status !== "appended") {
    throw new Error("the append was refused");
  }
  return result.event.workspaceSequence;
};

// ---------------------------------------------------------------------------
// 1. Two clients, one session, over HTTP against one database
// ---------------------------------------------------------------------------

test("two processes: create, join, lane, plan conflict, and a replay that agrees", {
  skip: SKIP_REASON,
}, async (t) => {
  const workspace = await seedWorkspace();
  const first = await startProcess(t);
  const second = await startProcess(t);

  const ownerToken = await signIn(first, workspace.workspaceId, workspace.owner, "owner");
  const editorToken = await signIn(second, workspace.workspaceId, workspace.editor, "editor");

  // --- A creates the session on process one -------------------------------
  const sessionId = randomUUID() as SessionId;
  const created = await post(
    sessionsUrl(first, workspace.workspaceId),
    {
      sessionId,
      goal: "close the exit gate over a database",
      baseCommit: BASE_COMMIT,
    },
    ownerToken,
  );
  assert.equal(created.status, 201);

  // --- B reads it on process two ------------------------------------------
  const seen = await get(`${sessionsUrl(second, workspace.workspaceId)}/${sessionId}`, editorToken);
  assert.equal(seen.status, 200, "a session created by one process is visible to the other");
  assert.equal(asObject(asObject(seen.body).session).goal, "close the exit gate over a database");
  assert.equal((asObject(seen.body).participants as unknown[]).length, 1);

  // --- B joins ------------------------------------------------------------
  const joined = await post(
    `${sessionsUrl(second, workspace.workspaceId)}/${sessionId}/participants`,
    { userId: workspace.editor },
    editorToken,
  );
  assert.equal(joined.status, 201, "joining is a creation, so it answers 201");
  const participants = asObject(joined.body).participants as { userId: string; role: string }[];
  assert.equal(participants.length, 2);
  assert.equal(participants.find((entry) => entry.userId === workspace.editor)?.role, "editor");

  // --- B joins a lane, and A sees it --------------------------------------
  const laneId = randomUUID() as LaneId;
  const lane = await post(
    `${sessionsUrl(second, workspace.workspaceId)}/${sessionId}/lanes`,
    { laneId, providerId: "claude-code", capabilities: CAPABILITIES },
    editorToken,
  );
  assert.equal(lane.status, 201);
  const lanes = await get(
    `${sessionsUrl(first, workspace.workspaceId)}/${sessionId}/lanes`,
    ownerToken,
  );
  assert.equal(lanes.status, 200);
  const laneList = asObject(lanes.body).lanes as { laneId: string; actorId: string }[];
  assert.equal(laneList.length, 1);
  assert.equal(laneList[0]?.actorId, workspace.editor);

  // --- A plans a step; A wins the version; B's stale write is refused ------
  const stepId = randomUUID() as PlanStepId;
  const planUrl = `${sessionsUrl(first, workspace.workspaceId)}/${sessionId}/plan`;
  const step = await post(`${planUrl}/steps`, { stepId, title: "write the adapter" }, ownerToken);
  assert.equal(step.status, 201);
  assert.equal(asObject(step.body).version, 1);

  const won = await post(
    `${planUrl}/steps/${stepId}/update`,
    {
      expectedVersion: 1,
      title: "write the adapter and its test",
    },
    ownerToken,
  );
  assert.equal(won.status, 200);
  assert.equal(asObject(won.body).version, 2);

  const lost = await post(
    `${sessionsUrl(second, workspace.workspaceId)}/${sessionId}/plan/steps/${stepId}/update`,
    { expectedVersion: 1, state: "in_progress" },
    editorToken,
  );
  assert.equal(lost.status, 409, "a stale write is a conflict, never a silent overwrite");
  const details = asObject(asObject(lost.body).details);
  assert.equal(details.currentVersion, 2);
  // The winning row rides along, so B can reconcile without a second request.
  assert.equal(asObject(details.step).title, "write the adapter and its test");
  assert.equal(asObject(details.step).state, "pending");

  // --- A's plan read on process one agrees with B's on process two --------
  const planFromSecond = await get(
    `${sessionsUrl(second, workspace.workspaceId)}/${sessionId}/plan`,
    editorToken,
  );
  assert.equal(planFromSecond.status, 200);
  const steps = asObject(planFromSecond.body).steps as { stepId: string; version: number }[];
  assert.equal(steps.length, 1);
  assert.equal(steps[0]?.version, 2);

  // --- B comments on the step, at the version it just read ---------------
  const commentId = randomUUID();
  const commentUrl = `${sessionsUrl(second, workspace.workspaceId)}/${sessionId}/comments`;
  const commented = await post(
    commentUrl,
    {
      commentId,
      body: "this rename loses the test's intent",
      anchor: { kind: "plan_step", stepId, stepVersion: 2 },
    },
    editorToken,
  );
  assert.equal(commented.status, 201);
  assert.equal(asObject(commented.body).anchorState, "anchored");

  // A sees it on the other process, because it is a row and not a message.
  const commentsFromFirst = await get(
    `${sessionsUrl(first, workspace.workspaceId)}/${sessionId}/comments`,
    ownerToken,
  );
  assert.equal(commentsFromFirst.status, 200);
  const comments = asObject(commentsFromFirst.body).comments as {
    commentId: string;
    anchorState: string;
  }[];
  assert.equal(comments.length, 1);
  assert.equal(comments[0]?.commentId, commentId);
  assert.equal(comments[0]?.anchorState, "anchored");

  // --- and when A moves the step on, B's comment says so ------------------
  const moved = await post(
    `${planUrl}/steps/${stepId}/update`,
    {
      expectedVersion: 2,
      state: "in_progress",
    },
    ownerToken,
  );
  assert.equal(moved.status, 200);

  const afterwards = await get(commentUrl, editorToken);
  assert.equal(afterwards.status, 200);
  const reread = asObject(afterwards.body).comments as { anchorState: string }[];
  // The anchor is a record, not a pointer: the comment did not re-target, and it
  // did not vanish. It says "outdated", which is the honest answer.
  assert.equal(reread[0]?.anchorState, "outdated");
});

// ---------------------------------------------------------------------------
// 2. The durable log, a live stream, a disconnect, and a resume
// ---------------------------------------------------------------------------

test("an event appended by one process reaches a stream held by the other, and resumes after a drop", {
  skip: SKIP_REASON,
}, async (t) => {
  const workspace = await seedWorkspace();
  const first = await startProcess(t);
  const second = await startProcess(t);

  const ownerToken = await signIn(first, workspace.workspaceId, workspace.owner, "owner");
  const editorToken = await signIn(second, workspace.workspaceId, workspace.editor, "editor");

  const sessionId = randomUUID() as SessionId;
  assert.equal(
    (
      await post(
        sessionsUrl(first, workspace.workspaceId),
        {
          sessionId,
          goal: "durable delivery across processes",
          baseCommit: BASE_COMMIT,
        },
        ownerToken,
      )
    ).status,
    201,
  );

  // A ticket minted by process two, presented to process one: same key, same
  // database, so the credential means the same thing at both ends.
  const ticket = await mintTicket(second, editorToken);
  const stream = await openStream(eventsUrl(first, workspace.workspaceId, `ticket=${ticket}`));
  assert.equal(stream.status, 200);
  assert.match(stream.contentType ?? "", /text\/event-stream/);

  // --- the event is produced by the OTHER process --------------------------
  const firstSequence = await appendEvent(second, workspace, sessionId, 1);
  assert.equal(firstSequence, 1);

  await stream.waitFor((frames) => frames.some((frame) => frame.event === "activity"));
  const delivered = stream.frames.find((frame) => frame.event === "activity");
  assert.equal(delivered?.id, "1", "the frame carries the cursor a client resumes from");
  assert.equal(asObject(JSON.parse(delivered?.data ?? "{}")).workspaceSequence, 1);

  // --- the client drops, two events happen while it is away ---------------
  stream.close();
  await appendEvent(second, workspace, sessionId, 2);
  await appendEvent(second, workspace, sessionId, 3);

  // --- and it reconnects with the cursor it had ---------------------------
  const resumed = await openStream(
    eventsUrl(first, workspace.workspaceId, `ticket=${ticket}&after=0`),
    { "last-event-id": "1" },
  );
  assert.equal(resumed.status, 200);
  await resumed.waitFor((frames) => frames.some((frame) => frame.id === "3"));
  assert.deepEqual(
    resumed.frames.filter((frame) => frame.event === "activity").map((frame) => frame.id),
    ["2", "3"],
    "Last-Event-ID outranks a stale `after`, so the client is not replayed",
  );
  resumed.close();

  // --- the replay route tells the same story, and says whether it is done --
  const page = await get(
    activityUrl(second, workspace.workspaceId, "after=0&limit=1"),
    editorToken,
  );
  assert.equal(page.status, 200);
  assert.equal((asObject(page.body).events as unknown[]).length, 1);
  assert.equal(asObject(page.body).nextCursor, 1);
  assert.equal(asObject(page.body).latest, 3);
  assert.equal(asObject(page.body).caughtUp, false, "one page of three is not caught up");

  const rest = await get(
    activityUrl(second, workspace.workspaceId, "after=1&limit=10"),
    editorToken,
  );
  assert.equal(asObject(rest.body).nextCursor, 3);
  assert.equal(asObject(rest.body).caughtUp, true);

  // A client that never connected reads the whole log from zero and lands
  // exactly where the two live ones are — the gate's "canonical state".
  const all = await get(activityUrl(first, workspace.workspaceId, "after=0&limit=100"), ownerToken);
  assert.deepEqual(
    (asObject(all.body).events as { workspaceSequence: number }[]).map(
      (event) => event.workspaceSequence,
    ),
    [1, 2, 3],
  );
});

// ---------------------------------------------------------------------------
// 3. Revocation closes a socket that is reading a durable log
// ---------------------------------------------------------------------------

test("a member removed mid-stream gets one revoked frame and a closed socket", {
  skip: SKIP_REASON,
}, async (t) => {
  const workspace = await seedWorkspace();
  const first = await startProcess(t);
  const second = await startProcess(t);

  const ownerToken = await signIn(first, workspace.workspaceId, workspace.owner, "owner");
  const editorToken = await signIn(second, workspace.workspaceId, workspace.editor, "editor");

  const sessionId = randomUUID() as SessionId;
  assert.equal(
    (
      await post(
        sessionsUrl(first, workspace.workspaceId),
        {
          sessionId,
          goal: "revocation over a durable log",
          baseCommit: BASE_COMMIT,
        },
        ownerToken,
      )
    ).status,
    201,
  );
  await appendEvent(second, workspace, sessionId, 1);

  const ticket = await mintTicket(second, editorToken);
  const stream = await openStream(eventsUrl(first, workspace.workspaceId, `ticket=${ticket}`));
  assert.equal(stream.status, 200);
  // The stream is live and has already delivered the backlog.
  await stream.waitFor((frames) => frames.some((frame) => frame.id === "1"));
  assert.equal(stream.ended(), false);

  // The removal happens through the OTHER process, on a different connection —
  // the stream's only way to learn about it is the membership row.
  await first.ports.membershipWrites.removeMembership(
    workspace.editor,
    workspace.workspaceId,
    new Date().toISOString(),
  );

  await stream.waitFor((frames) => frames.some((frame) => frame.event === "revoked"));
  // The frame exists so a client can tell a revocation from a network drop: one
  // must not be retried, the other should be.
  assert.deepEqual(
    JSON.parse(stream.frames.find((frame) => frame.event === "revoked")?.data ?? "{}"),
    {
      reason: "membership-removed",
    },
  );
  // And then the socket is CLOSED, not left to expire — ADR-0003's criterion.
  await stream.waitForEnd();

  // The removed member's next request is refused by the other process too, and
  // refused as UNAUTHORIZED rather than forbidden — because the token itself is
  // dead. `isInactive` collapses "revoked" and "membership removed" into one
  // predicate, and that predicate can only fire if the device read surfaces
  // `removedAt` (see §6.19 of progress.md: it did not, until this checkpoint).
  // So this assertion is the HTTP-level proof that the second lookup works.
  const afterwards = await get(sessionsUrl(second, workspace.workspaceId), editorToken);
  assert.equal(afterwards.status, 401);
  assert.equal(asObject(afterwards.body).code, "unauthorized");
  const noTicket = await post(`${second.baseUrl}/v1/realtime/ticket`, {}, editorToken);
  assert.equal(noTicket.status, 401, "a removed member cannot mint a new stream credential either");
});

// ---------------------------------------------------------------------------
// 4. Roles over HTTP
// ---------------------------------------------------------------------------

test("each role sees and does only what it is permitted", { skip: SKIP_REASON }, async (t) => {
  const workspace = await seedWorkspace();
  const first = await startProcess(t);

  const ownerToken = await signIn(first, workspace.workspaceId, workspace.owner, "owner");
  const editorToken = await signIn(first, workspace.workspaceId, workspace.editor, "editor");
  const viewerToken = await signIn(first, workspace.workspaceId, workspace.viewer, "viewer");
  const commenterToken = await signIn(
    first,
    workspace.workspaceId,
    workspace.commenter,
    "commenter",
  );

  const sessionId = randomUUID() as SessionId;
  assert.equal(
    (
      await post(
        sessionsUrl(first, workspace.workspaceId),
        {
          sessionId,
          goal: "roles are enforced where the write happens",
          baseCommit: BASE_COMMIT,
        },
        ownerToken,
      )
    ).status,
    201,
  );

  const planUrl = `${sessionsUrl(first, workspace.workspaceId)}/${sessionId}/plan`;
  const stepId = randomUUID() as PlanStepId;

  // A viewer and a commenter may read the plan...
  for (const token of [viewerToken, commenterToken]) {
    assert.equal((await get(planUrl, token)).status, 200);
  }
  // ...and neither may write it.
  for (const token of [viewerToken, commenterToken]) {
    const refused = await post(`${planUrl}/steps`, { stepId, title: "not mine to write" }, token);
    assert.equal(refused.status, 403);
    assert.equal(asObject(refused.body).code, "forbidden");
  }

  // An editor may.
  assert.equal(
    (await post(`${planUrl}/steps`, { stepId, title: "mine" }, editorToken)).status,
    201,
  );

  // A stranger — a live user who is not a member — is refused without learning
  // whether the workspace exists.
  const strangerId = randomUUID() as UserId;
  await pool().query("insert into users (id, email, display_name) values ($1, $2, $3)", [
    strangerId,
    `${strangerId}@example.test`,
    "Stranger",
  ]);
  // The fixture route refuses to mint a device for a non-member, which is the
  // first gate; the second is that a device from another workspace cannot reach
  // this one.
  const strangerSession = await send(`${first.baseUrl}/v1/auth/fixture-session`, {
    method: "POST",
    body: { userId: strangerId, workspaceId: workspace.workspaceId, role: "viewer" },
  });
  assert.equal(strangerSession.status, 404);
});

// ---------------------------------------------------------------------------
// 5. Presence: live, expiring, and never in the durable log
// ---------------------------------------------------------------------------

test("presence crosses processes, expires on its own, and never reaches the activity log", {
  skip: SKIP_REASON,
}, async (t) => {
  const workspace = await seedWorkspace();
  const first = await startProcess(t);
  const second = await startProcess(t);

  const ownerToken = await signIn(first, workspace.workspaceId, workspace.owner, "owner");
  const editorToken = await signIn(second, workspace.workspaceId, workspace.editor, "editor");

  const sessionId = randomUUID() as SessionId;
  assert.equal(
    (
      await post(
        sessionsUrl(first, workspace.workspaceId),
        {
          sessionId,
          goal: "who is here",
          baseCommit: BASE_COMMIT,
        },
        ownerToken,
      )
    ).status,
    201,
  );
  // Presence inside a session requires being in it, so the editor joins.
  assert.equal(
    (
      await post(
        `${sessionsUrl(second, workspace.workspaceId)}/${sessionId}/participants`,
        { userId: workspace.editor },
        editorToken,
      )
    ).status,
    201,
  );

  const presenceUrl = (process: Process, query = ""): string =>
    `${process.baseUrl}/v1/workspaces/${workspace.workspaceId}/presence${query}`;

  // --- the editor beats on process two, with a one-second lease -----------
  const beat = await post(
    presenceUrl(second),
    {
      sessionId,
      path: "src/index.ts",
      ttlMs: 1_000,
    },
    editorToken,
  );
  assert.equal(beat.status, 200, "a heartbeat is an update, so it answers 200");

  // --- the owner sees it on process one -----------------------------------
  const listed = await get(presenceUrl(first, `?sessionId=${sessionId}`), ownerToken);
  assert.equal(listed.status, 200);
  const leases = asObject(listed.body).presence as {
    userId: string;
    path?: string;
    sessionId?: string;
  }[];
  assert.equal(leases.length, 1);
  assert.equal(leases[0]?.userId, workspace.editor);
  assert.equal(leases[0]?.path, "src/index.ts");
  assert.equal(leases[0]?.sessionId, sessionId);

  // --- and the durable log did not move -----------------------------------
  // This is the criterion's second half: presence is DISTINCT from durable
  // activity. A heartbeat that appended an event would advance every
  // subscriber's cursor for a coloured dot.
  const log = await get(activityUrl(second, workspace.workspaceId, "after=0"), editorToken);
  assert.equal(log.status, 200);
  assert.deepEqual(asObject(log.body).events, []);
  assert.equal(asObject(log.body).latest, 0);

  // --- the lease expires with nothing running -----------------------------
  await pollUntil(
    async () => {
      const current = await get(presenceUrl(first, `?sessionId=${sessionId}`), ownerToken);
      return (asObject(current.body).presence as unknown[]).length === 0;
    },
    5_000,
    "the one-second lease to expire",
  );

  // --- and a heartbeat brings it back, because a lease is renewable -------
  assert.equal((await post(presenceUrl(first), { sessionId }, ownerToken)).status, 200);
  const renewed = await get(presenceUrl(second, `?sessionId=${sessionId}`), editorToken);
  assert.equal((asObject(renewed.body).presence as unknown[]).length, 1);

  // Still nothing in the log, after three heartbeats and a read.
  const logAgain = await get(activityUrl(first, workspace.workspaceId, "after=0"), ownerToken);
  assert.deepEqual(asObject(logAgain.body).events, []);
});
