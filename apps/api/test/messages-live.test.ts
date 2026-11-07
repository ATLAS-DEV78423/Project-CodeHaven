import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import type { LaneId, SessionId, UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import {
  laneCapabilityResultSchema,
  messageListResultSchema,
  messageReceiptResultSchema,
  messageSendResultSchema,
} from "@codehaven/contracts";
import { Pool, type PoolClient } from "pg";
import { applyMigrations } from "../../../packages/db/src/index.ts";
import { createPostgresPorts } from "../src/adapters/postgres.ts";
import { createApiServer } from "../src/server.ts";

// The identity-header sign-in seam is gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS; this suite opts in explicitly, like every
// other route suite.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

/**
 * The message plane over HTTP, against a real Postgres.
 *
 * WHAT THIS FILE IS FOR
 *
 * The load-bearing property of the whole increment is the idempotency key: a
 * send that is retried must leave ONE row, and the retry must say so. That is
 * a property of a unique constraint under a real transaction, so a mock of the
 * adapter would prove nothing about it — the mock would be the thing that
 * deduplicates. So this suite runs against the live database, through the real
 * routes, with migration 0019 applied.
 *
 * It also proves the two credential kinds on ONE route set. A lane capability
 * is not a person and a person is not a lane, and the interesting failures are
 * the ones where a credential of one kind is used where the other kind is
 * expected: a lane reading another lane's inbox, a lane acknowledging a
 * message addressed elsewhere, a member of another workspace reaching this
 * one.
 *
 * The schema is per-run and dropped afterwards, exactly as
 * `postgres-notifications-live.test.ts` does it: the live suites run
 * concurrently, and a shared `public` schema would let them see each other's
 * rows.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = !DATABASE_URL && "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../packages/db/migrations");

/** The server's clock. Pinned, so an expiry is a fact rather than a wait. */
const CLOCK = new Date("2026-11-06T12:00:00.000Z");
const REALTIME_SECRET = "message-plane-test-secret";

let pool: Pool | undefined;
let schema: string | undefined;
let server: Server | undefined;
let baseUrl = "";

const db = (): Pool => {
  if (pool === undefined) {
    throw new Error("the DATABASE_URL-gated setup did not run");
  }
  return pool;
};

const admin = (): Pool => {
  if (DATABASE_URL === undefined) {
    throw new Error("DATABASE_URL is not set");
  }
  return new Pool({ connectionString: DATABASE_URL });
};

/** Run statements with the tenant context, the way the adapter does. */
const inWorkspace = async <T>(
  workspaceId: WorkspaceId,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> => {
  const client = await db().connect();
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
  schema = `api_messages_${randomUUID().replaceAll("-", "")}`;
  const bootstrap = admin();
  await bootstrap.query(`create schema ${schema}`);
  await bootstrap.end();

  pool = new Pool({ connectionString: DATABASE_URL, options: `-c search_path=${schema}` });
  await applyMigrations({
    migrationsDir: MIGRATIONS_DIR,
    execute: async (sql) => {
      await db().query(sql);
    },
    readApplied: async () => {
      const result = await db().query<{ version: string }>(
        "select version from schema_migrations order by version",
      );
      return result.rows.map((row) => row.version);
    },
  });

  const ports = createPostgresPorts({ pool: db() });
  const api = createApiServer({
    ports: { devices: ports.devices, memberships: ports.memberships },
    sessionPorts: ports.collaboration,
    messagePorts: {
      messages: ports.messages,
      sessions: ports.collaboration.sessions,
      lanes: ports.collaboration.lanes,
      memberships: ports.memberships,
      activity: ports.activity,
    },
    realtimeSecret: REALTIME_SECRET,
    now: () => CLOCK,
  });

  await new Promise<void>((resolve) => {
    api.listen(0, "127.0.0.1", () => resolve());
  });
  const address = api.address();
  assert.ok(address !== null && typeof address === "object");
  server = api;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server !== undefined) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server?.close(() => resolve());
    });
    server = undefined;
  }
  if (pool !== undefined) {
    await pool.end();
    pool = undefined;
  }
  if (schema !== undefined && DATABASE_URL !== undefined) {
    const teardown = admin();
    await teardown.query(`drop schema if exists ${schema} cascade`);
    await teardown.end();
    schema = undefined;
  }
});

// ---------------------------------------------------------------------------
// The fixtures
// ---------------------------------------------------------------------------

type World = {
  readonly workspaceId: WorkspaceId;
  readonly otherWorkspaceId: WorkspaceId;
  readonly memberId: UserId;
  readonly outsiderId: UserId;
  readonly sessionId: SessionId;
  readonly laneA: LaneId;
  readonly laneB: LaneId;
  readonly memberToken: string;
  readonly outsiderToken: string;
};

const seedUser = async (userId: UserId): Promise<void> => {
  await db().query("insert into users (id, email, display_name) values ($1, $2, $3)", [
    userId,
    `${userId}@example.test`,
    "Message Test",
  ]);
};

const seedWorkspace = async (workspaceId: WorkspaceId, ownerUserId: UserId): Promise<void> => {
  await db().query("insert into workspaces (id, name, owner_user_id) values ($1, $2, $3)", [
    workspaceId,
    "Message Workspace",
    ownerUserId,
  ]);
};

const seedMembership = async (options: {
  readonly workspaceId: WorkspaceId;
  readonly userId: UserId;
  readonly role: WorkspaceRole;
}): Promise<void> => {
  await inWorkspace(options.workspaceId, (client) =>
    client.query(
      `insert into memberships (id, workspace_id, user_id, role) values ($1, $2, $3, $4)`,
      [randomUUID(), options.workspaceId, options.userId, options.role],
    ),
  );
};

const seedSession = async (options: {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly createdBy: UserId;
}): Promise<void> => {
  await inWorkspace(options.workspaceId, (client) =>
    client.query(
      `insert into sessions (id, workspace_id, goal, base_commit, state, created_by, created_at, updated_at)
       values ($1, $2, 'talk about the migration', $3, 'open', $4, $5, $5)`,
      [options.sessionId, options.workspaceId, "a".repeat(40), options.createdBy, CLOCK],
    ),
  );
};

const seedLane = async (options: {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly laneId: LaneId;
  readonly actorId: UserId;
}): Promise<void> => {
  await inWorkspace(options.workspaceId, (client) =>
    client.query(
      `insert into lanes (id, workspace_id, session_id, actor_id, provider_id, capabilities, joined_at, updated_at)
       values ($1, $2, $3, $4, 'codex', '{}'::jsonb, $5, $5)`,
      [options.laneId, options.workspaceId, options.sessionId, options.actorId, CLOCK],
    ),
  );
};

const signInAs = async (
  userId: UserId,
  workspaceId: WorkspaceId,
  role: WorkspaceRole,
): Promise<string> => {
  const response = await fetch(`${baseUrl}/v1/auth/fixture-session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userId, workspaceId, role }),
  });
  assert.equal(response.status, 200, "the fixture sign-in must succeed");
  const body = (await response.json()) as { accessToken?: string };
  assert.ok(typeof body.accessToken === "string");
  return body.accessToken;
};

/** A workspace with two people, two lanes and one session. */
const seedWorld = async (): Promise<World> => {
  const workspaceId = randomUUID() as WorkspaceId;
  const otherWorkspaceId = randomUUID() as WorkspaceId;
  const memberId = randomUUID() as UserId;
  const outsiderId = randomUUID() as UserId;
  const sessionId = randomUUID() as SessionId;
  const laneA = randomUUID() as LaneId;
  const laneB = randomUUID() as LaneId;

  await seedUser(memberId);
  await seedUser(outsiderId);
  await seedWorkspace(workspaceId, memberId);
  await seedWorkspace(otherWorkspaceId, outsiderId);
  await seedMembership({ workspaceId, userId: memberId, role: "owner" });
  await seedMembership({ workspaceId: otherWorkspaceId, userId: outsiderId, role: "owner" });
  await seedSession({ workspaceId, sessionId, createdBy: memberId });
  await seedLane({ workspaceId, sessionId, laneId: laneA, actorId: memberId });
  await seedLane({ workspaceId, sessionId, laneId: laneB, actorId: memberId });

  const memberToken = await signInAs(memberId, workspaceId, "owner");
  const outsiderToken = await signInAs(outsiderId, otherWorkspaceId, "owner");

  return {
    workspaceId,
    otherWorkspaceId,
    memberId,
    outsiderId,
    sessionId,
    laneA,
    laneB,
    memberToken,
    outsiderToken,
  };
};

// ---------------------------------------------------------------------------
// The calls
// ---------------------------------------------------------------------------

type JsonResponse = { readonly status: number; readonly body: unknown };

const readJson = async (response: Response): Promise<JsonResponse> => ({
  status: response.status,
  body: await response.json(),
});

const asObject = (value: unknown): Record<string, unknown> => {
  assert.ok(typeof value === "object" && value !== null, "the body must be an object");
  return value as Record<string, unknown>;
};

const send = async (options: {
  readonly world: World;
  readonly to: unknown;
  readonly body: string;
  readonly idempotencyKey: string;
  readonly token?: string;
  readonly capability?: string;
  readonly workspaceId?: WorkspaceId;
}): Promise<JsonResponse> => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.token !== undefined) {
    headers.authorization = `Bearer ${options.token}`;
  }
  if (options.capability !== undefined) {
    headers["x-codehaven-lane-capability"] = options.capability;
  }
  const workspaceId = options.workspaceId ?? options.world.workspaceId;
  const response = await fetch(`${baseUrl}/v1/workspaces/${workspaceId}/messages`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      body: options.body,
      to: options.to,
      idempotencyKey: options.idempotencyKey,
    }),
  });
  return readJson(response);
};

const list = async (options: {
  readonly world: World;
  readonly token?: string;
  readonly capability?: string;
  readonly query?: string;
  readonly workspaceId?: WorkspaceId;
}): Promise<JsonResponse> => {
  const headers: Record<string, string> = {};
  if (options.token !== undefined) {
    headers.authorization = `Bearer ${options.token}`;
  }
  if (options.capability !== undefined) {
    headers["x-codehaven-lane-capability"] = options.capability;
  }
  const workspaceId = options.workspaceId ?? options.world.workspaceId;
  const suffix = options.query === undefined ? "" : `?${options.query}`;
  const response = await fetch(`${baseUrl}/v1/workspaces/${workspaceId}/messages${suffix}`, {
    headers,
  });
  return readJson(response);
};

const receipt = async (options: {
  readonly world: World;
  readonly messageIds: readonly string[];
  readonly state: "delivered" | "consumed";
  readonly token?: string;
  readonly capability?: string;
  readonly workspaceId?: WorkspaceId;
}): Promise<JsonResponse> => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.token !== undefined) {
    headers.authorization = `Bearer ${options.token}`;
  }
  if (options.capability !== undefined) {
    headers["x-codehaven-lane-capability"] = options.capability;
  }
  const workspaceId = options.workspaceId ?? options.world.workspaceId;
  const response = await fetch(`${baseUrl}/v1/workspaces/${workspaceId}/messages/receipt`, {
    method: "POST",
    headers,
    body: JSON.stringify({ messageIds: options.messageIds, state: options.state }),
  });
  return readJson(response);
};

const mintCapability = async (options: {
  readonly world: World;
  readonly laneId: LaneId;
  readonly token: string;
}): Promise<string> => {
  const response = await fetch(
    `${baseUrl}/v1/workspaces/${options.world.workspaceId}/lanes/${options.laneId}/capability`,
    { method: "POST", headers: { authorization: `Bearer ${options.token}` } },
  );
  assert.equal(response.status, 201, "the capability must be minted");
  const body = laneCapabilityResultSchema.parse(await response.json());
  assert.equal(body.capability.laneId, options.laneId);
  assert.equal(body.capability.workspaceId, options.world.workspaceId);
  return body.capability.token;
};

/**
 * How many rows the table holds, read outside the application's code path.
 *
 * It is still read INSIDE the tenant context: `agent_messages` has forced row
 * level security, so a direct query without `codehaven.workspace_id` sees zero
 * rows no matter how many were written. An assertion made outside the context
 * would pass on an empty table and prove nothing.
 */
const countMessages = async (workspaceId: WorkspaceId): Promise<number> =>
  inWorkspace(workspaceId, async (client) => {
    const result = await client.query<{ count: number }>(
      "select count(*)::int as count from agent_messages where workspace_id = $1",
      [workspaceId],
    );
    return result.rows[0]?.count ?? -1;
  });

// ---------------------------------------------------------------------------
// The send, and the key that makes a retry safe
// ---------------------------------------------------------------------------

test("a send writes one row, and the same key twice writes one row and says so", {
  skip: SKIP_REASON,
}, async () => {
  const world = await seedWorld();

  const first = await send({
    world,
    token: world.memberToken,
    to: { kind: "lane", laneId: world.laneA },
    body: "the migration needs a second index",
    idempotencyKey: "key-one",
  });
  assert.equal(first.status, 201);
  const sent = messageSendResultSchema.parse(first.body);
  assert.equal(sent.deduplicated, false);
  assert.equal(sent.message.body, "the migration needs a second index");
  assert.equal(sent.message.workspaceId, world.workspaceId);
  assert.equal(sent.message.sessionId, world.sessionId);
  assert.deepEqual(sent.message.from, { kind: "human", userId: world.memberId });
  assert.deepEqual(sent.message.to, { kind: "lane", laneId: world.laneA });
  assert.equal(sent.message.status, "pending");
  assert.equal(await countMessages(world.workspaceId), 1);

  // The retry. The same key, the same body — a crash between the write and the
  // acknowledgement, or a timeout the caller retried.
  const second = await send({
    world,
    token: world.memberToken,
    to: { kind: "lane", laneId: world.laneA },
    body: "the migration needs a second index",
    idempotencyKey: "key-one",
  });
  assert.equal(second.status, 201);
  const repeated = messageSendResultSchema.parse(second.body);
  assert.equal(repeated.deduplicated, true, "the second send must report the deduplication");
  assert.equal(repeated.message.messageId, sent.message.messageId, "it is the same message");
  assert.equal(await countMessages(world.workspaceId), 1, "a retry must not write a second row");
});

test("a member of another workspace cannot send, read or receipt", { skip: SKIP_REASON }, async () => {
  const world = await seedWorld();
  const sent = await send({
    world,
    token: world.memberToken,
    to: { kind: "lane", laneId: world.laneA },
    body: "a message this workspace owns",
    idempotencyKey: "key-tenant",
  });
  assert.equal(sent.status, 201);
  const message = messageSendResultSchema.parse(sent.body).message;

  // The outsider's own workspace: the path names a workspace they are not a
  // member of, and the refusal must be the same one for all three routes.
  const outsiderSend = await send({
    world,
    workspaceId: world.workspaceId,
    token: world.outsiderToken,
    to: { kind: "lane", laneId: world.laneA },
    body: "a message from outside",
    idempotencyKey: "key-outsider",
  });
  assert.equal(outsiderSend.status, 403);
  assert.equal(asObject(outsiderSend.body).code, "forbidden");

  const outsiderList = await list({ world, token: world.outsiderToken });
  assert.equal(outsiderList.status, 403);
  assert.equal(asObject(outsiderList.body).code, "forbidden");

  const outsiderReceipt = await receipt({
    world,
    token: world.outsiderToken,
    messageIds: [message.messageId],
    state: "delivered",
  });
  assert.equal(outsiderReceipt.status, 403);
  assert.equal(asObject(outsiderReceipt.body).code, "forbidden");

  assert.equal(await countMessages(world.workspaceId), 1, "a refused send writes nothing");
});

// ---------------------------------------------------------------------------
// The lane capability
// ---------------------------------------------------------------------------

test("a lane capability speaks as its own lane and sees only its own inbox", {
  skip: SKIP_REASON,
}, async () => {
  const world = await seedWorld();
  const capabilityB = await mintCapability({
    world,
    laneId: world.laneB,
    token: world.memberToken,
  });

  // It sends as lane B. The sender is taken from the credential; the body
  // cannot name one, so a lane cannot speak as another lane.
  const sent = await send({
    world,
    capability: capabilityB,
    to: { kind: "lane", laneId: world.laneA },
    body: "lane B is handing the migration over",
    idempotencyKey: "key-lane",
  });
  assert.equal(sent.status, 201);
  const message = messageSendResultSchema.parse(sent.body).message;
  assert.deepEqual(message.from, { kind: "lane", laneId: world.laneB });

  // Its own inbox is empty: the message was addressed to lane A.
  const own = await list({ world, capability: capabilityB });
  assert.equal(own.status, 200);
  assert.deepEqual(messageListResultSchema.parse(own.body).messages, []);

  // Widening the view by naming another lane does not work: the caller's lane
  // is the credential's lane, whatever the query says.
  const widened = await list({
    world,
    capability: capabilityB,
    query: `laneId=${world.laneA}`,
  });
  assert.equal(widened.status, 200);
  assert.deepEqual(messageListResultSchema.parse(widened.body).messages, []);

  // And it cannot acknowledge a message addressed to somebody else.
  const refused = await receipt({
    world,
    capability: capabilityB,
    messageIds: [message.messageId],
    state: "delivered",
  });
  assert.equal(refused.status, 404);
  assert.equal(asObject(refused.body).code, "not_found");
});

test("a lane capability reaches its own inbox and acts in no other workspace", {
  skip: SKIP_REASON,
}, async () => {
  const world = await seedWorld();
  const capabilityA = await mintCapability({
    world,
    laneId: world.laneA,
    token: world.memberToken,
  });

  const sent = await send({
    world,
    capability: capabilityA,
    to: { kind: "lane", laneId: world.laneA },
    body: "lane A talking to itself, addressed to lane A",
    idempotencyKey: "key-self",
  });
  assert.equal(sent.status, 201);
  const message = messageSendResultSchema.parse(sent.body).message;

  const inbox = await list({ world, capability: capabilityA });
  assert.equal(inbox.status, 200);
  const listed = messageListResultSchema.parse(inbox.body).messages;
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.messageId, message.messageId);

  // The same capability, used against the other workspace's path.
  const elsewhere = await list({
    world,
    capability: capabilityA,
    workspaceId: world.otherWorkspaceId,
  });
  assert.equal(elsewhere.status, 403);
  assert.equal(asObject(elsewhere.body).code, "forbidden");
});

// ---------------------------------------------------------------------------
// The receipt
// ---------------------------------------------------------------------------

test("a receipt moves forward, and a receipt that does not advance is refused", {
  skip: SKIP_REASON,
}, async () => {
  const world = await seedWorld();
  const capabilityA = await mintCapability({
    world,
    laneId: world.laneA,
    token: world.memberToken,
  });
  const sent = await send({
    world,
    capability: capabilityA,
    to: { kind: "lane", laneId: world.laneA },
    body: "the receipt moves me forward",
    idempotencyKey: "key-receipt",
  });
  const messageId = messageSendResultSchema.parse(sent.body).message.messageId;

  const delivered = await receipt({
    world,
    capability: capabilityA,
    messageIds: [messageId],
    state: "delivered",
  });
  assert.equal(delivered.status, 200);
  const deliveredMessages = messageReceiptResultSchema.parse(delivered.body).messages;
  assert.equal(deliveredMessages.length, 1);
  assert.equal(deliveredMessages[0]?.status, "delivered");

  const consumed = await receipt({
    world,
    capability: capabilityA,
    messageIds: [messageId],
    state: "consumed",
  });
  assert.equal(consumed.status, 200);
  assert.equal(messageReceiptResultSchema.parse(consumed.body).messages[0]?.status, "consumed");

  // Backwards: `consumed` is terminal.
  const backwards = await receipt({
    world,
    capability: capabilityA,
    messageIds: [messageId],
    state: "delivered",
  });
  assert.equal(backwards.status, 409);
  assert.equal(asObject(backwards.body).code, "conflict");

  // And a repeated receipt does not advance anything either.
  const repeated = await receipt({
    world,
    capability: capabilityA,
    messageIds: [messageId],
    state: "consumed",
  });
  assert.equal(repeated.status, 409);
});

test("a receipt for a message the caller never received is refused", { skip: SKIP_REASON }, async () => {
  const world = await seedWorld();
  const capabilityB = await mintCapability({
    world,
    laneId: world.laneB,
    token: world.memberToken,
  });
  const sent = await send({
    world,
    token: world.memberToken,
    to: { kind: "lane", laneId: world.laneA },
    body: "addressed to lane A",
    idempotencyKey: "key-not-mine",
  });
  const messageId = messageSendResultSchema.parse(sent.body).message.messageId;

  const refused = await receipt({
    world,
    capability: capabilityB,
    messageIds: [messageId],
    state: "delivered",
  });
  assert.equal(refused.status, 404);
  assert.equal(asObject(refused.body).code, "not_found");

  // And an id that was never written is refused the same way, so the two are
  // indistinguishable.
  const absent = await receipt({
    world,
    capability: capabilityB,
    messageIds: [randomUUID()],
    state: "delivered",
  });
  assert.equal(absent.status, 404);
  assert.deepEqual(asObject(absent.body), asObject(refused.body));
});

// ---------------------------------------------------------------------------
// The expiry
// ---------------------------------------------------------------------------

test("a message past its expiry reads as expired and cannot be acknowledged", {
  skip: SKIP_REASON,
}, async () => {
  const world = await seedWorld();
  const capabilityA = await mintCapability({
    world,
    laneId: world.laneA,
    token: world.memberToken,
  });

  // Written straight into the table, because the point of the case is a row
  // whose deadline has passed — a wait would prove the same thing a day
  // later.
  const messageId = randomUUID();
  await inWorkspace(world.workspaceId, (client) =>
    client.query(
      `insert into agent_messages
         (id, workspace_id, session_id, from_user_id, to_kind, to_lane_id, body, status,
          idempotency_key, created_at, expires_at)
       values ($1, $2, $3, $4, 'lane', $5, 'this one lapsed', 'pending', $6, $7, $8)`,
      [
        messageId,
        world.workspaceId,
        world.sessionId,
        world.memberId,
        world.laneA,
        "key-expired",
        new Date(CLOCK.getTime() - 60 * 60 * 1000),
        new Date(CLOCK.getTime() - 30 * 60 * 1000),
      ],
    ),
  );

  const inbox = await list({ world, capability: capabilityA });
  assert.equal(inbox.status, 200);
  const listed = messageListResultSchema.parse(inbox.body).messages;
  const lapsed = listed.find((message) => message.messageId === messageId);
  assert.ok(lapsed, "the lapsed message is still in the inbox");
  assert.equal(lapsed.status, "expired");

  // It can never move forward again.
  const refused = await receipt({
    world,
    capability: capabilityA,
    messageIds: [messageId],
    state: "delivered",
  });
  assert.equal(refused.status, 409);
  assert.equal(asObject(refused.body).code, "conflict");
});

// ---------------------------------------------------------------------------
// The announcement
// ---------------------------------------------------------------------------

test("the send appends a lane.message event whose payload carries no body", {
  skip: SKIP_REASON,
}, async () => {
  const world = await seedWorld();
  const sent = await send({
    world,
    token: world.memberToken,
    to: { kind: "lane", laneId: world.laneA },
    body: "the words must not reach the event log",
    idempotencyKey: "key-signal",
  });
  assert.equal(sent.status, 201);
  const message = messageSendResultSchema.parse(sent.body).message;

  // `activity_events` is also under forced RLS: the read outside the app's
  // code path still has to name the tenant, or it sees an empty log by design.
  const events = await inWorkspace(world.workspaceId, (client) =>
    client.query<{ type: string; payload: Record<string, unknown> }>(
      "select type, payload from activity_events where workspace_id = $1 and type = 'lane.message'",
      [world.workspaceId],
    ),
  );
  assert.equal(events.rows.length, 1, "one announcement per send");
  const payload = events.rows[0]?.payload ?? {};
  assert.equal(payload.messageId, message.messageId);
  assert.equal(payload.sessionId, world.sessionId);
  assert.equal(payload.status, "pending");
  assert.ok(!("body" in payload), "the payload must not carry the body");
  assert.ok(
    !JSON.stringify(payload).includes("the words must not reach the event log"),
    "the body must not appear anywhere in the payload",
  );
});
