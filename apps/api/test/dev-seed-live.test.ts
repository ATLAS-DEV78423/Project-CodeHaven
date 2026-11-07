import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { after, test } from "node:test";
import { Pool } from "pg";
import { applyMigrations } from "../../../packages/db/src/index.ts";
import { createPostgresPorts } from "../src/adapters/postgres.ts";
import { createRecordingEmailPort } from "../src/credentials/email.ts";
import { DEVELOPMENT_SEED_EMAIL, seedDevelopment } from "../src/dev-seed.ts";

/**
 * The development seed against a real Postgres (Tasks 3b and 3c).
 *
 * The unit suite proves the reuse path against the memory adapters; this file
 * proves it against the stores `pnpm dev` actually runs — the same
 * `createPostgresPorts` the composition root builds — because the reuse reads
 * are RLS-policed joins (`listWorkspacesForUser` under `codehaven.user_id`,
 * `listSessions` under the workspace), and an in-memory pass proves nothing
 * about those.
 *
 * The claims:
 * - seed twice against one database with one base commit, and the second run
 *   returns the first's ids and adds no rows (3b);
 * - seed again at a base commit the stored session does not have, and the ids
 *   that CHANGE are exactly the session and its lane (3c) — the account and the
 *   workspace are still the first run's, and the stale session survives
 *   untouched as the history it is.
 *
 * Each test owns one freshly migrated schema: the seed owns the fixed address
 * `dev@codehaven.local`, so two tests in one schema would be one run's residue
 * read as the other's reuse. The ids of the second run therefore change ONLY in
 * the stale case, which is what the second test asserts.
 *
 * Every test skips unless `DATABASE_URL` is set — no Postgres, no claim. The
 * suite is run against the embedded cluster (`node scripts/live-db.mjs up`),
 * whose role is `nosuperuser nobypassrls`, per `postgres-ports-live.test.ts`.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = !DATABASE_URL && "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../packages/db/migrations");

const PASSWORD = "a seed passphrase for the live suite";

/** The two object ids the base-commit tests use: a commit, and the one after it. */
const BASE_A = "a".repeat(40);
const BASE_B = "b".repeat(40);

type ScratchDatabase = { readonly pool: Pool; readonly schema: string };

/** Schemas this file made, so a failure mid-test still leaves no scratch behind. */
const created: ScratchDatabase[] = [];

const openDatabase = async (): Promise<ScratchDatabase> => {
  if (DATABASE_URL === undefined) {
    throw new Error("DATABASE_URL is not set");
  }
  const schema = `api_dev_seed_${randomUUID().replaceAll("-", "")}`;
  const bootstrap = new Pool({ connectionString: DATABASE_URL });
  await bootstrap.query(`create schema ${schema}`);
  await bootstrap.end();

  const pool = new Pool({ connectionString: DATABASE_URL, options: `-c search_path=${schema}` });
  const scratch: ScratchDatabase = { pool, schema };
  created.push(scratch);
  await applyMigrations({
    migrationsDir: MIGRATIONS_DIR,
    execute: async (sql) => {
      await pool.query(sql);
    },
    readApplied: async () => {
      const result = await pool.query<{ version: string }>(
        "select version from schema_migrations order by version",
      );
      return result.rows.map((row) => row.version);
    },
  });
  return scratch;
};

const closeDatabase = async (scratch: ScratchDatabase): Promise<void> => {
  await scratch.pool.end();
  const index = created.indexOf(scratch);
  if (index !== -1) {
    created.splice(index, 1);
  }
  if (DATABASE_URL !== undefined) {
    const teardown = new Pool({ connectionString: DATABASE_URL });
    await teardown.query(`drop schema if exists ${scratch.schema} cascade`);
    await teardown.end();
  }
};

after(async () => {
  for (const scratch of [...created]) {
    await closeDatabase(scratch);
  }
});

/** The ten stores `seedDevelopment` writes through, from the real Postgres ports. */
const seedPortsOf = (pool: Pool) => {
  const ports = createPostgresPorts({ pool });
  return {
    ports,
    seedPorts: {
      accounts: ports.accounts,
      credentials: ports.credentials,
      challenges: ports.challenges,
      workspaces: ports.workspaces,
      membershipWrites: ports.membershipWrites,
      memberships: ports.memberships,
      repositoryLinks: ports.repositoryLinks,
      sessions: ports.collaboration.sessions,
      lanes: ports.collaboration.lanes,
      audit: ports.audit,
    },
  };
};

test("seeding twice against one database reuses the account, workspace, session and lane", {
  skip: SKIP_REASON,
}, async () => {
  const scratch = await openDatabase();
  const { ports, seedPorts } = seedPortsOf(scratch.pool);

  const first = await seedDevelopment({
    ports: seedPorts,
    email: createRecordingEmailPort(),
    password: PASSWORD,
  });

  const second = await seedDevelopment({
    ports: seedPorts,
    email: createRecordingEmailPort(),
    password: PASSWORD,
  });

  // The same ids — the lines `main.ts` prints, and `dev.mjs` parses, are the
  // lines the first run printed.
  assert.equal(second.email, first.email);
  assert.equal(second.workspaceId, first.workspaceId);
  assert.equal(second.sessionId, first.sessionId);
  assert.equal(second.laneId, first.laneId);

  // Read back through the policed port, not a superuser's raw query: the
  // account has exactly one workspace, the seed's, and it holds exactly one
  // session with exactly one lane.
  const account = await ports.accounts.findByNormalizedEmail(DEVELOPMENT_SEED_EMAIL);
  assert.ok(account !== undefined);
  const workspaces = await ports.workspaces.listWorkspacesForUser(account.userId);
  assert.equal(workspaces.length, 1);
  assert.equal(workspaces[0]?.workspaceId, first.workspaceId);

  const sessions = await ports.collaboration.sessions.listSessions(first.workspaceId);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0]?.sessionId, first.sessionId);
  assert.equal(sessions[0]?.state, "open");

  const lanes = await ports.collaboration.lanes.listLanes(first.workspaceId, first.sessionId);
  assert.equal(lanes.length, 1);
  assert.equal(lanes[0]?.laneId, first.laneId);

  await closeDatabase(scratch);
});

test("seeding at a moved base commit opens a new session and lane, and only those two", {
  skip: SKIP_REASON,
}, async () => {
  const scratch = await openDatabase();
  const { ports, seedPorts } = seedPortsOf(scratch.pool);

  const first = await seedDevelopment({
    ports: seedPorts,
    email: createRecordingEmailPort(),
    password: PASSWORD,
    baseCommit: BASE_A,
  });

  // The control: a run at the SAME base changes nothing — 3b's reuse. Without
  // this the next assertion would pass even if the seed always minted a new
  // session, and would prove nothing about a moved HEAD.
  const same = await seedDevelopment({
    ports: seedPorts,
    email: createRecordingEmailPort(),
    password: PASSWORD,
    baseCommit: BASE_A,
  });
  assert.equal(same.sessionId, first.sessionId);
  assert.equal(same.laneId, first.laneId);

  // A run at a MOVED base — what `dev.mjs` sends the second time round once the
  // repository has any new commit. The stored session's base is not this one, so
  // handing it back would be refused by the bridge as `stale_base`.
  const moved = await seedDevelopment({
    ports: seedPorts,
    email: createRecordingEmailPort(),
    password: PASSWORD,
    baseCommit: BASE_B,
  });

  // Only the session and its lane changed; the account and workspace are reused.
  assert.notEqual(moved.sessionId, first.sessionId);
  assert.notEqual(moved.laneId, first.laneId);
  assert.equal(moved.email, first.email);
  assert.equal(moved.workspaceId, first.workspaceId);

  // The new session carries the new base — the value the lane start sends — and
  // has one live lane of its own, so the preview and the run have something to
  // name.
  const opened = await ports.collaboration.sessions.findSession(moved.workspaceId, moved.sessionId);
  assert.equal(opened?.baseCommit, BASE_B);
  assert.equal(opened?.state, "open");

  const newLanes = await ports.collaboration.lanes.listLanes(moved.workspaceId, moved.sessionId);
  assert.equal(newLanes.length, 1);
  assert.equal(newLanes[0]?.laneId, moved.laneId);
  assert.equal(newLanes[0]?.leftAt, undefined);

  // The stale session is left exactly as it was: same base, still open, not
  // edited and not closed. Sessions are append-only; the seed does not invent
  // an update to one.
  const stale = await ports.collaboration.sessions.findSession(first.workspaceId, first.sessionId);
  assert.equal(stale?.baseCommit, BASE_A);
  assert.equal(stale?.state, "open");
  assert.equal(stale?.closedAt, undefined);

  // Two open seed sessions, and still one account with one workspace.
  const sessions = await ports.collaboration.sessions.listSessions(first.workspaceId);
  assert.equal(sessions.length, 2);
  const account = await ports.accounts.findByNormalizedEmail(DEVELOPMENT_SEED_EMAIL);
  assert.ok(account !== undefined);
  const workspaces = await ports.workspaces.listWorkspacesForUser(account.userId);
  assert.equal(workspaces.length, 1);

  await closeDatabase(scratch);
});
