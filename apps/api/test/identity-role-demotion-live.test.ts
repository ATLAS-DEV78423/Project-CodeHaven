// The fixture-session seam is gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS; this suite opts in explicitly, like every
// other route suite, so the gate is proven to exist by nothing else setting it.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import path from "node:path";
import test, { after, before, type TestContext } from "node:test";
import type { UserId, WorkspaceId } from "@codehaven/contracts";
import { Pool, type PoolClient } from "pg";
import { applyMigrations } from "../../../packages/db/src/index.ts";
import { createPostgresPorts } from "../src/adapters/postgres.ts";
import { createApiServer } from "../src/server.ts";

/**
 * A demotion takes effect on the next request, against a real database.
 *
 * WHAT IS REAL
 *
 * The server, the database and the rows. This file starts the real
 * `createApiServer` over Postgres ports in its own schema, signs in through the
 * real fixture-session route, and then changes the membership row with plain
 * SQL — the way a future role-change route would — and asks the SAME access
 * token to do an owner-only thing again.
 *
 * The unit suites prove the rule against a map. This one proves it against the
 * thing the rule exists for: a `memberships` row under `force row level
 * security`, read through the adapter that has to set the tenant context to
 * see it at all. A rule that only holds against a Map is a rule that has never
 * met the policy.
 *
 * WHAT IT DOES NOT PROVE
 *
 * That a role-change route exists — none does. This file writes the row
 * directly, so it proves the READ side of the fix: the demotion is honoured by
 * the next request. It does not prove that anything can cause a demotion.
 */

const DATABASE_URL = process.env.DATABASE_URL;
// `false` when a database is available, so the option does not skip the test.
const SKIP_REASON = !DATABASE_URL && "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../packages/db/migrations");

const FORBIDDEN = {
  code: "forbidden",
  message: "the actor is not allowed to perform this action",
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

before(async () => {
  if (DATABASE_URL === undefined) {
    return;
  }
  // One schema per suite, dropped afterwards. `node --test` runs files
  // concurrently, and migrating the shared database while another suite reads
  // it is how CI failed once already.
  schema = `api_role_demotion_${randomUUID().replaceAll("-", "")}`;
  const setup = admin();
  await setup.query(`create schema ${schema}`);
  await setup.end();

  const database = pool();
  await applyMigrations({
    migrationsDir: MIGRATIONS_DIR,
    execute: async (sql) => {
      await database.query(sql);
    },
    readApplied: async () => {
      const result = await database.query<{ version: string }>(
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

type Json = { readonly status: number; readonly body: unknown };

const post = async (
  url: string,
  body: unknown,
  token?: string,
): Promise<Json> => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
};

/** Run a statement with the workspace setting in the same transaction. */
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

const startProcess = async (t: TestContext): Promise<{ readonly baseUrl: string }> => {
  const database = pool();
  const ports = createPostgresPorts({ pool: database });
  const server: Server = createApiServer({
    ports: { devices: ports.devices, memberships: ports.memberships },
    invitationPorts: {
      invitations: ports.invitations,
      membershipWrites: ports.membershipWrites,
      repositoryLinks: ports.repositoryLinks,
      audit: ports.audit,
    },
    workspacePorts: {
      workspaces: ports.workspaces,
      membershipWrites: ports.membershipWrites,
      repositoryLinks: ports.repositoryLinks,
      audit: ports.audit,
    },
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

type Seeded = {
  readonly owner: UserId;
  readonly stranger: UserId;
  readonly laterStranger: UserId;
  readonly workspaceId: WorkspaceId;
};

/** A workspace with one owner, seeded the way the schema demands: in context. */
const seed = async (database: Pool): Promise<Seeded> => {
  const owner = randomUUID() as UserId;
  const stranger = randomUUID() as UserId;
  const laterStranger = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;

  for (const userId of [owner, stranger, laterStranger]) {
    await database.query("insert into users (id, email, display_name) values ($1, $2, $3)", [
      userId,
      `${userId}@example.test`,
      "Test User",
    ]);
  }
  await database.query("insert into workspaces (id, name, owner_user_id) values ($1, $2, $3)", [
    workspaceId,
    "Test Workspace",
    owner,
  ]);
  await inWorkspace(database, workspaceId, (client) =>
    client.query(
      `insert into memberships (id, workspace_id, user_id, role)
       values ($1, $2, $3, 'owner')`,
      [randomUUID(), workspaceId, owner],
    ),
  );
  return { owner, stranger, laterStranger, workspaceId };
};

test("a demoted owner loses an owner-only route on the next request", { skip: SKIP_REASON }, async (t) => {
  const database = pool();
  const api = await startProcess(t);
  const { owner, stranger, laterStranger, workspaceId } = await seed(database);

  const signedIn = await post(`${api.baseUrl}/v1/auth/fixture-session`, {
    userId: owner,
    workspaceId,
    role: "owner",
  });
  assert.equal(signedIn.status, 200);
  const token = (signedIn.body as { accessToken: string }).accessToken;

  // The owner-only route answers for the role the actor holds NOW.
  const allowed = await post(
    `${api.baseUrl}/v1/workspaces/${workspaceId}/members`,
    { userId: stranger, role: "viewer" },
    token,
  );
  assert.equal(allowed.status, 201);

  // The demotion: the membership row changes, exactly as a role-change route
  // would change it.
  await inWorkspace(database, workspaceId, (client) =>
    client.query("update memberships set role = 'editor' where user_id = $1", [owner]),
  );

  // The device row still says `owner` — it is the snapshot it was always meant
  // to be, and it did not move. If the actor were still built from it, the next
  // request would succeed exactly as the one above did.
  const device = await database.query<{ role: string }>(
    "select role from devices where user_id = $1",
    [owner],
  );
  assert.equal(device.rows[0]?.role, "owner");

  // The SAME token, on the SAME route, is now refused. The member it names is
  // one nobody has added yet, so the only thing that can refuse this request
  // is the role the actor holds now.
  const refused = await post(
    `${api.baseUrl}/v1/workspaces/${workspaceId}/members`,
    { userId: laterStranger, role: "viewer" },
    token,
  );
  assert.equal(refused.status, 403);
  assert.deepEqual(refused.body, FORBIDDEN);
});

test("a re-signed-in session reports the demoted role", { skip: SKIP_REASON }, async (t) => {
  const database = pool();
  const api = await startProcess(t);
  const { owner, workspaceId } = await seed(database);

  await inWorkspace(database, workspaceId, (client) =>
    client.query("update memberships set role = 'editor' where user_id = $1", [owner]),
  );

  // Signing in with the old role is refused: the membership is the authority,
  // not the request body. The client is told to notice.
  const stale = await post(`${api.baseUrl}/v1/auth/fixture-session`, {
    userId: owner,
    workspaceId,
    role: "owner",
  });
  assert.equal(stale.status, 403);

  // And signing in with the role the membership actually holds works, and the
  // session body reports it.
  const fresh = await post(`${api.baseUrl}/v1/auth/fixture-session`, {
    userId: owner,
    workspaceId,
    role: "editor",
  });
  assert.equal(fresh.status, 200);
  const body = fresh.body as { role: string; accessToken: string };
  assert.equal(body.role, "editor");

  // The new device row records the role it was bound with.
  const device = await database.query<{ role: string }>(
    "select role from devices where user_id = $1",
    [owner],
  );
  assert.equal(device.rows[0]?.role, "editor");
});
