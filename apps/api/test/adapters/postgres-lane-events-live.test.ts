import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { after, before, test } from "node:test";
import {
  agentCapabilitiesSchema,
  type EventId,
  type LaneEventEnvelope,
  type LaneId,
  laneEventEnvelopeSchema,
  providerIdSchema,
  type RunId,
  type SessionId,
  type UserId,
  type WorkspaceId,
} from "@codehaven/contracts";
import { Pool, type PoolClient } from "pg";
import { applyMigrations } from "../../../../packages/db/src/index.ts";
import { createPostgresPorts, type PostgresPorts } from "../../src/adapters/postgres.ts";

/**
 * `LaneEventPort` against a real Postgres.
 *
 * WHAT THIS FILE IS FOR
 *
 * `createPostgresLaneEventPort` was written against migration 0015 and had no
 * caller: the lane-event route was only ever proven against the in-memory
 * adapter, so "durable lane events" was a claim about a table nothing wrote.
 * This file drives the port directly and reads the table back through a SECOND
 * pool, which is what a restart is. If the adapter were a stub backed by a map,
 * every assertion here would fail on the reconnect — that is deliberate.
 *
 * The load-bearing assertion is the duplicate: the same envelope twice must
 * leave one row and return the ORIGINAL `laneSequence`. The idempotency rule is
 * `sameLaneEventEnvelope` in `lane-events.ts`, which the adapter already calls;
 * this file verifies that against the store instead of trusting the read, and
 * does not implement a second comparison.
 *
 * WHAT IT DOES NOT CLAIM
 *
 * It does not prove the route or the service's authorization — that is
 * `lane-event-routes.test.ts` and `lane-events.test.ts`. It does not prove the
 * agent producer: nothing emits these envelopes yet (task C).
 */

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = !DATABASE_URL && "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../../packages/db/migrations");

const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const OCCURRED_AT = "2026-10-24T16:00:00.000Z";

let pool: Pool | undefined;
let schema: string | undefined;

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

const ports = (): PostgresPorts => createPostgresPorts({ pool: db() });

/** Run statements with the tenant context set, the way the adapter does. */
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

/** Counts rows through SQL, not through the port: a stub cannot pass this. */
const laneEventRows = (scope: LaneScope): Promise<number> =>
  inWorkspace(scope.workspaceId, async (client) => {
    const result = await client.query<{ count: number }>(
      "select count(*)::int as count from lane_events where lane_id = $1",
      [scope.laneId],
    );
    return result.rows[0]?.count ?? -1;
  });

before(async () => {
  if (DATABASE_URL === undefined) {
    return;
  }
  // A uniquely named schema per run: the whole file works inside it and drops
  // it afterwards, so nothing outlives the test.
  schema = `api_lane_events_${randomUUID().replaceAll("-", "")}`;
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
});

after(async () => {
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

type LaneScope = {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly laneId: LaneId;
  readonly actorId: UserId;
};

/**
 * A user, a workspace, an open session and an idle lane — the rows `lane_events`
 * has foreign keys to. Each test gets its own, so no test depends on another's.
 */
const seedLane = async (): Promise<LaneScope> => {
  const actorId = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await db().query("insert into users (id, email, display_name) values ($1, $2, $3)", [
    actorId,
    `${actorId}@example.test`,
    "Lane Actor",
  ]);
  await db().query("insert into workspaces (id, name, owner_user_id) values ($1, $2, $3)", [
    workspaceId,
    "Lane Workspace",
    actorId,
  ]);

  const sessionId = randomUUID() as SessionId;
  const createdAt = new Date().toISOString();
  const { sessions, lanes } = ports().collaboration;
  const created = await sessions.createSession(
    {
      sessionId,
      workspaceId,
      goal: "watch the first run",
      baseCommit: BASE_COMMIT,
      state: "open",
      createdBy: actorId,
      createdAt,
    },
    { sessionId, workspaceId, userId: actorId, joinedAsRole: "owner", joinedAt: createdAt },
  );
  assert.equal(created, true, "the fixture session must exist before a lane can");

  const laneId = randomUUID() as LaneId;
  const saved = await lanes.saveLane({
    laneId,
    workspaceId,
    sessionId,
    actorId,
    providerId: providerIdSchema.parse("opencode"),
    capabilities: agentCapabilitiesSchema.parse({
      structuredEvents: true,
      approvals: false,
      cancellation: true,
      resume: true,
      hooks: false,
      modelSelection: true,
      transcriptExport: true,
      localOnly: true,
    }),
    agentStatus: "idle",
    coordinationState: "active",
    joinedAt: createdAt,
  });
  assert.equal(saved, true, "the fixture lane must exist before an event can reference it");

  return { workspaceId, sessionId, laneId, actorId };
};

const envelopeFor = (options: {
  readonly runId: RunId;
  readonly runSequence: number;
  readonly eventId?: EventId;
}): LaneEventEnvelope =>
  laneEventEnvelopeSchema.parse({
    eventId: options.eventId ?? (randomUUID() as EventId),
    runId: options.runId,
    runSequence: options.runSequence,
    type: "progress_summary",
    agentState: "running",
    occurredAt: OCCURRED_AT,
    detail: "reading the composition root",
    changedPaths: ["apps/api/src/main.ts"],
  });

test("an appended lane event survives a reconnect, cursor and content intact", {
  skip: SKIP_REASON,
}, async () => {
  const scope = await seedLane();
  const runId = randomUUID() as RunId;
  const envelope = envelopeFor({ runId, runSequence: 1 });

  const appended = await ports().laneEvents.append({ ...scope, envelope, agentStatus: "working" });
  assert.equal(appended?.status, "appended");
  assert.equal(appended?.status === "appended" ? appended.laneSequence : 0, 1);

  // A DIFFERENT pool and a different adapter set: this is what a restart does,
  // and it is the whole point of the table. The pool carries the same
  // `search_path` the suite's schema needs — without it this would look at
  // `public` and prove nothing about the row.
  const fresh = new Pool({ connectionString: DATABASE_URL, options: `-c search_path=${schema}` });
  try {
    const replay = await createPostgresPorts({ pool: fresh }).laneEvents.replay({
      workspaceId: scope.workspaceId,
      laneId: scope.laneId,
      after: 0,
      limit: 50,
    });

    assert.equal(replay.events.length, 1);
    assert.equal(replay.events[0]?.laneSequence, 1);
    assert.equal(replay.events[0]?.runSequence, 1);
    assert.equal(replay.events[0]?.eventId, envelope.eventId);
    assert.equal(replay.events[0]?.runId, runId);
    assert.equal(replay.events[0]?.type, "progress_summary");
    assert.equal(replay.events[0]?.agentState, "running");
    assert.equal(replay.events[0]?.detail, "reading the composition root");
    assert.deepEqual(replay.events[0]?.changedPaths, ["apps/api/src/main.ts"]);
    assert.equal(replay.events[0]?.occurredAt, OCCURRED_AT);
    assert.equal(replay.latest, 1);
  } finally {
    await fresh.end();
  }

  assert.equal(await laneEventRows(scope), 1, "the row exists in the table, not only in the port");
});

test("the same event id twice stores one row and returns the original sequence", {
  skip: SKIP_REASON,
}, async () => {
  const scope = await seedLane();
  const envelope = envelopeFor({ runId: randomUUID() as RunId, runSequence: 1 });

  const first = await ports().laneEvents.append({ ...scope, envelope });
  assert.equal(first?.status, "appended");
  assert.equal(first?.status === "appended" ? first.laneSequence : 0, 1);

  // A producer that timed out and retried must not have to guess whether its
  // first attempt landed, and it must not be renumbered: the original cursor is
  // the one the client has already advanced past.
  const retry = await ports().laneEvents.append({ ...scope, envelope });
  assert.equal(retry?.status, "duplicate");
  assert.equal(retry?.status === "duplicate" ? retry.laneSequence : 0, 1);
  assert.equal(
    first?.status === "appended" && retry?.status === "duplicate"
      ? retry.recordedAt === first.recordedAt
      : false,
    true,
    "a duplicate returns the original recorded stamp",
  );

  assert.equal(await laneEventRows(scope), 1, "a retry allocates no second row");

  // The next genuinely new event takes sequence 2: the retry did not consume one.
  const second = await ports().laneEvents.append({
    ...scope,
    envelope: envelopeFor({ runId: envelope.runId, runSequence: 2 }),
  });
  assert.equal(second?.status, "appended");
  assert.equal(second?.status === "appended" ? second.laneSequence : 0, 2);
});

test("a reused event id with different content is a conflict and writes nothing", {
  skip: SKIP_REASON,
}, async () => {
  const scope = await seedLane();
  const envelope = envelopeFor({ runId: randomUUID() as RunId, runSequence: 1 });
  assert.equal((await ports().laneEvents.append({ ...scope, envelope }))?.status, "appended");

  // Same id, different words: the id is not a licence to overwrite history, and
  // `sameLaneEventEnvelope` is the single definition of "identical" that says so.
  const reused = await ports().laneEvents.append({
    ...scope,
    envelope: { ...envelope, detail: "a different status line" },
  });
  assert.deepEqual(reused, { status: "conflict", reason: "event_id_reused" });
  assert.equal(await laneEventRows(scope), 1, "a refused append leaves no row");
});

test("a run sequence that is not the next one is a conflict, not a second row", {
  skip: SKIP_REASON,
}, async () => {
  const scope = await seedLane();
  const runId = randomUUID() as RunId;
  assert.equal(
    (
      await ports().laneEvents.append({
        ...scope,
        envelope: envelopeFor({ runId, runSequence: 1 }),
      })
    )?.status,
    "appended",
  );

  // A gap and a repeat are the same refusal: the store's max(run_sequence) + 1.
  const gap = await ports().laneEvents.append({
    ...scope,
    envelope: envelopeFor({ runId, runSequence: 3 }),
  });
  assert.deepEqual(gap, { status: "conflict", reason: "run_sequence_conflict" });
  assert.equal(await laneEventRows(scope), 1);
});
