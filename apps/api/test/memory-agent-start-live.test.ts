// The fixture-session seam is gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS; this suite opts in explicitly, like every
// other route suite, so the gate is proven to exist by nothing else setting it.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import path from "node:path";
import test, { after, before, type TestContext } from "node:test";
import type { LaneId, MemoryId, SessionId, UserId, WorkspaceId } from "@codehaven/contracts";
import { Pool, type PoolClient } from "pg";
import { applyMigrations } from "../../../packages/db/src/index.ts";
import { createPostgresPorts } from "../src/adapters/postgres.ts";
import { createApiServer } from "../src/server.ts";

/**
 * Wave E5's gate: a memory written by one client is in another client's
 * agent-start package.
 *
 * WHAT THIS PROVES THAT THE ROUTE TEST CANNOT
 *
 * The route test runs one server over one in-memory store, so "the other client"
 * is a second token and nothing else. Here there are two servers, each with its
 * own pool and its own adapter set, over one database — which is what two desktop
 * clients look like from the database's side. The owner proposes and approves on
 * process one; the editor asks process two for its agent-start package and finds
 * the memory there.
 *
 * WHAT IT DOES NOT PROVE
 *
 * It does not prove freshness. The caller supplies the freshness results because
 * only the caller can see its checkout; this test supplies "fresh" for a path it
 * never read. That is the trust boundary by design — a lie about freshness misleads
 * the caller's own agent, while authorization stays server-side — and it means the
 * *drift* half of the fabric is still unproven until CP4's index lands.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../packages/db/migrations");

const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const HASH = "a".repeat(64);
const OCCURRED_AT = "2026-10-24T17:00:00.000Z";

const CAPABILITIES = {
  structuredEvents: true,
  approvals: false,
  cancellation: true,
  resume: true,
  hooks: false,
  modelSelection: true,
  transcriptExport: true,
  localOnly: true,
  memoryContext: true,
  structuredMemoryProposals: false,
};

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
  schema = `api_memory_share_${randomUUID().replaceAll("-", "")}`;
  const bootstrap = admin();
  await bootstrap.query(`create schema ${schema}`);
  await bootstrap.end();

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

type Process = { readonly baseUrl: string };

/** One server, its own pool, its own adapters — a client's view of the API. */
const startProcess = async (t: TestContext): Promise<Process> => {
  const database = pool();
  const ports = createPostgresPorts({ pool: database });
  const server: Server = createApiServer({
    ports: { devices: ports.devices, memberships: ports.memberships },
    sessionPorts: ports.collaboration,
    memoryPorts: { memory: ports.memory, memberships: ports.memberships, activity: ports.activity },
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  return { baseUrl: `http://127.0.0.1:${address.port}` };
};

type Json = { readonly status: number; readonly body: unknown };

const asObject = (value: unknown): Record<string, unknown> => {
  assert.ok(typeof value === "object" && value !== null, "the body must be an object");
  return value as Record<string, unknown>;
};

const send = async (
  url: string,
  init: { readonly method?: string; readonly body?: unknown; readonly token?: string },
): Promise<Json> => {
  const headers: Record<string, string> = { "content-type": "application/json" };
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

type Workspace = {
  readonly workspaceId: WorkspaceId;
  readonly owner: UserId;
  readonly editor: UserId;
};

const seedWorkspace = async (): Promise<Workspace> => {
  const workspaceId = randomUUID() as WorkspaceId;
  const owner = randomUUID() as UserId;
  const editor = randomUUID() as UserId;
  const setup = pool();

  for (const userId of [owner, editor]) {
    await setup.query("insert into users (id, email, display_name) values ($1, $2, $3)", [
      userId,
      `${userId}@example.test`,
      "Memory Sharing User",
    ]);
  }
  await setup.query("insert into workspaces (id, name, owner_user_id) values ($1, $2, $3)", [
    workspaceId,
    "Memory Sharing Workspace",
    owner,
  ]);
  for (const member of [
    { userId: owner, role: "owner" },
    { userId: editor, role: "editor" },
  ] as const) {
    await inWorkspace(setup, workspaceId, async (client) => {
      await client.query(
        "insert into memberships (id, workspace_id, user_id, role) values ($1, $2, $3, $4)",
        [randomUUID(), workspaceId, member.userId, member.role],
      );
    });
  }
  return { workspaceId, owner, editor };
};

const signIn = async (
  process: Process,
  workspaceId: WorkspaceId,
  userId: UserId,
  role: "owner" | "editor",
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

const content = (memoryId: MemoryId) => ({
  memoryId,
  scope: "workspace_shared",
  kind: "fact",
  statement: "A memory written on one client is readable on the other",
  claims: [],
  anchors: [{ kind: "file", path: "apps/api/src/server.ts", contentHash: HASH }],
  sourceRefs: [{ kind: "user_confirmed", refId: "ref-1", capturedAt: OCCURRED_AT }],
  confidence: 0.9,
  reasonCode: "user_confirmed",
});

test("a memory approved on one client is in the other client's agent-start package", async (t) => {
  if (DATABASE_URL === undefined) {
    t.skip(SKIP_REASON);
    return;
  }
  const first = await startProcess(t);
  const second = await startProcess(t);
  const workspace = await seedWorkspace();
  const ownerToken = await signIn(first, workspace.workspaceId, workspace.owner, "owner");
  const editorToken = await signIn(second, workspace.workspaceId, workspace.editor, "editor");

  const base = `${first.baseUrl}/v1/workspaces/${workspace.workspaceId}`;
  const sessionId = randomUUID() as SessionId;
  const laneId = randomUUID() as LaneId;
  const memoryId = randomUUID() as MemoryId;

  // The session and the lane belong to the collaboration surface; they exist here
  // because an agent-start package is per lane.
  assert.equal(
    (
      await post(
        `${base}/sessions`,
        { sessionId, goal: "share a memory", baseCommit: BASE_COMMIT },
        ownerToken,
      )
    ).status,
    201,
  );
  assert.equal(
    (
      await post(
        `${base}/sessions/${sessionId}/participants`,
        { userId: workspace.editor },
        ownerToken,
      )
    ).status,
    201,
  );
  assert.equal(
    (
      await post(
        `${base}/sessions/${sessionId}/lanes`,
        { laneId, providerId: "claude-code", capabilities: CAPABILITIES },
        editorToken,
      )
    ).status,
    201,
  );

  // Client one writes and settles the memory.
  assert.equal((await post(`${base}/memory`, content(memoryId), ownerToken)).status, 201);
  assert.equal(
    (
      await post(
        `${base}/memory/${memoryId}/decision`,
        { decision: "approve", reasonCode: "user_confirmed" },
        ownerToken,
      )
    ).status,
    200,
  );

  // Client two, on its own server, reads it and hands it to its agent.
  const secondBase = `${second.baseUrl}/v1/workspaces/${workspace.workspaceId}`;
  const listed = await send(`${secondBase}/memory`, { token: editorToken });
  assert.equal(listed.status, 200);
  const memories = asObject(listed.body).memories as { memoryId: string; status: string }[];
  assert.deepEqual(
    memories.map((memory) => [memory.memoryId, memory.status]),
    [[memoryId, "approved"]],
  );

  const pkg = await post(
    `${secondBase}/memory/agent-start`,
    {
      sessionId,
      laneId,
      userPrompt: "how does the memory surface work",
      freshness: [{ memoryId, state: "fresh", reasons: [], checkedAt: OCCURRED_AT }],
    },
    editorToken,
  );
  assert.equal(pkg.status, 200);
  const body = asObject(pkg.body);
  assert.deepEqual(
    (body.approvedMemory as { memoryId: string }[]).map((entry) => entry.memoryId),
    [memoryId],
  );
  assert.match(
    String(body.renderedInstructions),
    /A memory written on one client is readable on the other/,
  );
  // The prompt is rendered here and hashed; nothing in the package carries the
  // caller's checkout.
  assert.match(String(body.promptHash), /^[0-9a-f]{64}$/);
});
