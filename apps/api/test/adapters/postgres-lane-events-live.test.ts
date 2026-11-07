import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { after, before, test } from "node:test";
import {
  agentCapabilitiesSchema,
  type EventId,
  isoTimestampSchema,
  type LaneEventEnvelope,
  type LaneId,
  laneEventEnvelopeSchema,
  laneEventRecordSchema,
  providerIdSchema,
  type RunId,
  type SessionId,
  type UserId,
  type WorkspaceId,
} from "@codehaven/contracts";
import { Pool, type PoolClient } from "pg";
import { applyMigrations } from "../../../../packages/db/src/index.ts";
import { createPostgresPorts, type PostgresPorts } from "../../src/adapters/postgres.ts";
import type { LaneAgentStatus, LaneEventAppendResult } from "../../src/ports.ts";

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
 * agent producer: nothing emits these envelopes yet (task C). It does not prove
 * the SSE stream's watermark policy either — that is `realtime-stream.test.ts`,
 * which only ever had the in-memory port to run against.
 *
 * WHAT THE LAST FIVE TESTS ADD
 *
 * They run `changedAfter` — the notification read at
 * `apps/api/src/adapters/postgres-lane-events.ts:206` — against a real database:
 * the join to `lanes`, the exclusive `recorded_at >` boundary, the
 * `recorded_at, lane_id, lane_sequence` order, the tenant scope and the limit.
 * Until 2026-11-03 that SQL had never executed anywhere; the only tested
 * implementation of the same port was the in-memory one
 * (`memory-lane-events.ts:143`), so "the two agree" was a claim about a reading.
 *
 * Where a row's `recorded_at` has to be a specific value — the tie groups of the
 * order test, the scrambled page of the limit test — the row is stored by SQL
 * with an explicit stamp (`insertStoredEvent`) rather than by `append`. One
 * `append` is one transaction and `recorded_at` is `default now()`, so appends
 * can be made to share an instant almost never and can never be made to
 * contradict their own insertion order. An ordering assertion that cannot be
 * broken proves nothing; the read being asserted is still the production SQL.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = !DATABASE_URL && "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../../packages/db/migrations");

const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const OCCURRED_AT = "2026-10-24T16:00:00.000Z";

/**
 * A watermark every fixture row is after.
 *
 * The scope and limit tests are about which rows come back, not about where the
 * boundary sits, so they read from a constant in the far past instead of from a
 * stamp that depends on when the run happened.
 */
const BEFORE_FIXTURE_EVENTS = "2000-01-01T00:00:00.000000Z";

/**
 * Two lane ids with a known relative order: `LOW_LANE` sorts before `HIGH_LANE`
 * both as uuid bytes and as text.
 *
 * The order test's second key is `lane_id`, and the expectation has to be written
 * down rather than computed — two random uuids would make the test derive its own
 * answer from the rule it is supposed to be checking.
 */
const LOW_LANE = "00000000-0000-4000-8000-000000000001" as LaneId;
const HIGH_LANE = "00000000-0000-4000-8000-000000000002" as LaneId;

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

/** A scope with no lane in it yet: the rows `lanes` has foreign keys to. */
type WorkspaceScope = {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly actorId: UserId;
};

/**
 * A user, a workspace and an open session.
 *
 * Each test gets its own, so no test depends on another's rows.
 */
const seedWorkspace = async (): Promise<WorkspaceScope> => {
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
  const { sessions } = ports().collaboration;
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

  return { workspaceId, sessionId, actorId };
};

/**
 * One idle lane, in the scope given, with the status given.
 *
 * `laneId` is a parameter because the order test needs two lanes whose ids have a
 * known order — `lane_id` is the second sort key, and the expectation is written
 * down rather than derived. `agentStatus` is the projection the lane starts on;
 * `changedAfter` reports this column, so a test that wants to show the read
 * follows the projection needs to move it.
 */
const addLane = async (
  scope: WorkspaceScope,
  laneId: LaneId = randomUUID() as LaneId,
  agentStatus: LaneAgentStatus = "idle",
): Promise<LaneScope> => {
  const { lanes } = ports().collaboration;
  const saved = await lanes.saveLane({
    laneId,
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    actorId: scope.actorId,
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
    agentStatus,
    coordinationState: "active",
    joinedAt: new Date().toISOString(),
  });
  assert.equal(saved, true, "the fixture lane must exist before an event can reference it");

  return { ...scope, laneId };
};

/** Everything one lane event needs: a workspace, a session and one idle lane in it. */
const seedLane = async (): Promise<LaneScope> => addLane(await seedWorkspace());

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

/** The `stamp` a stored row carries, and the same instant one microsecond older. */
type StoredStamp = {
  readonly stamp: string;
  readonly older: string;
};

/**
 * One stored row's `recorded_at` at full microsecond precision, read from the column.
 *
 * WHY NOT `append`'s OWN `recordedAt`: `pg` hands back a JS `Date`, which has
 * millisecond resolution, and `toRecord` renders it with `toISOString()`
 * (`postgres-lane-events.ts:88`), so the string a caller is given is the stored
 * instant floored to the millisecond. A boundary test that passed that string as
 * `after` would be asking about an instant strictly OLDER than the row, and a
 * `>=` query would answer it exactly like a `>` one — the assertion would prove
 * nothing either way. Postgres' own arithmetic produces the one-microsecond
 * step, so no clock and no rounding is involved.
 */
const stampOf = async (scope: LaneScope, eventId: EventId): Promise<StoredStamp> => {
  const rows = await inWorkspace(scope.workspaceId, async (client) => {
    const result = await client.query<StoredStamp>(
      `select to_char(recorded_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as stamp,
              to_char((recorded_at - interval '1 microsecond') at time zone 'utc',
                      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as older
         from lane_events
        where workspace_id = $1 and lane_id = $2 and event_id = $3`,
      [scope.workspaceId, scope.laneId, eventId],
    );
    return result.rows;
  });
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`no stored row for event ${eventId}`);
  }
  return { stamp: row.stamp, older: row.older };
};

/**
 * Store one event with an exact `recorded_at`, by SQL rather than by `append`.
 *
 * See the header: the order and limit tests need ties and an order that
 * contradicts the insertion order, which `now()` will not supply on demand. The
 * row is written inside the workspace's tenant context — the same context the
 * port's own append uses — so it is subject to the same row-level security, and
 * the `returning` below fails the test loudly if a policy refuses it.
 */
const insertStoredEvent = async (
  scope: LaneScope,
  fixture: {
    readonly laneSequence: number;
    readonly recordedAt: string;
    readonly detail: string;
    readonly eventId?: EventId;
  },
): Promise<EventId> => {
  const eventId = fixture.eventId ?? (randomUUID() as EventId);
  const stored = await inWorkspace(scope.workspaceId, async (client) => {
    const result = await client.query<{ event_id: string }>(
      `insert into lane_events
         (id, workspace_id, session_id, lane_id, event_id, run_id, run_sequence, lane_sequence,
          type, agent_state, detail, occurred_at, recorded_at)
       values ($1, $2, $3, $4, $5, $6, 1, $7, 'progress_summary', 'running', $8, $9, $10)
       returning event_id`,
      [
        randomUUID(),
        scope.workspaceId,
        scope.sessionId,
        scope.laneId,
        eventId,
        randomUUID(),
        fixture.laneSequence,
        fixture.detail,
        OCCURRED_AT,
        fixture.recordedAt,
      ],
    );
    return result.rows[0]?.event_id;
  });
  assert.equal(stored, eventId, "the fixture row must be stored, not refused by a policy");
  return eventId;
};

/** The stamp an append reported. A fixture append that stored nothing is not a case to assert about. */
const appendedStamp = (result: LaneEventAppendResult): string => {
  if (result === undefined || result.status !== "appended") {
    throw new Error("a fixture append did not store a row");
  }
  return result.recordedAt;
};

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

test("browser activity round-trips durably and requires a phase", {
  skip: SKIP_REASON,
}, async () => {
  const scope = await seedLane();
  const envelope = laneEventEnvelopeSchema.parse({
    ...envelopeFor({ runId: randomUUID() as RunId, runSequence: 1 }),
    type: "browser_activity",
    browserActivity: "started",
  });
  const appended = await ports().laneEvents.append({ ...scope, envelope });
  assert.equal(appended?.status, "appended");
  const replay = await ports().laneEvents.replay({
    workspaceId: scope.workspaceId,
    laneId: scope.laneId,
    after: 0,
    limit: 10,
  });
  assert.equal(replay.events.length, 1);
  assert.equal(replay.events[0]?.type, "browser_activity");
  assert.equal(replay.events[0]?.browserActivity, "started");
  assert.deepEqual(
    await ports().laneEvents.append({
      ...scope,
      envelope: { ...envelope, browserActivity: "finished" },
    }),
    { status: "conflict", reason: "event_id_reused" },
    "retry comparison includes the persisted browser phase",
  );

  await assert.rejects(
    inWorkspace(scope.workspaceId, async (client) => {
      await client.query(
        `insert into lane_events
           (id, workspace_id, session_id, lane_id, event_id, run_id, run_sequence, lane_sequence,
            type, agent_state, occurred_at)
         values ($1, $2, $3, $4, $5, $6, 2, 2, 'browser_activity', 'running', $7)`,
        [randomUUID(), scope.workspaceId, scope.sessionId, scope.laneId, randomUUID(), randomUUID(), OCCURRED_AT],
      );
    }),
    /check constraint/i,
  );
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

test("changedAfter announces a stored change with the lane's current agent status", {
  skip: SKIP_REASON,
}, async () => {
  const scope = await seedLane();
  const runId = randomUUID() as RunId;
  const first = envelopeFor({ runId, runSequence: 1 });
  const second = envelopeFor({ runId, runSequence: 2 });

  const firstAppended = await ports().laneEvents.append({
    ...scope,
    envelope: first,
    agentStatus: "waiting",
  });
  assert.equal(firstAppended?.status, "appended");
  const secondAppended = await ports().laneEvents.append({
    ...scope,
    envelope: second,
    agentStatus: "interrupted",
  });
  assert.equal(secondAppended?.status, "appended");

  // One microsecond before the older of the two rows: both are then "since the
  // watermark", and which one is older is data (the stored `recorded_at`), not a
  // clock the test happens to read.
  const { older } = await stampOf(scope, first.eventId);
  const changes = await ports().laneEvents.changedAfter({
    workspaceId: scope.workspaceId,
    after: older,
    limit: 10,
  });

  assert.deepEqual(
    changes.map((change) => [change.laneId, change.event.laneSequence, change.event.eventId]),
    [
      [scope.laneId, 1, first.eventId],
      [scope.laneId, 2, second.eventId],
    ],
  );

  // `agentStatus` is the JOIN's column — `lanes.agent_status` as it reads at the
  // moment of the query, not a field of the event. The second append moved the
  // projection, so the row appended while the lane was `waiting` now reports
  // `interrupted`; a read that answered with the event's own `agentState`, or
  // with the projection as of that event, fails here.
  assert.deepEqual(
    changes.map((change) => change.agentStatus),
    ["interrupted", "interrupted"],
  );
  for (const change of changes) {
    assert.equal(change.event.agentState, "running");
    assert.notEqual(change.agentStatus, change.event.agentState);
  }

  // The event rides back as the contract's record, not as a bag of columns.
  const record = laneEventRecordSchema.parse(changes[0]?.event);
  assert.equal(record.type, "progress_summary");
  assert.equal(record.agentState, "running");
  assert.equal(record.detail, "reading the composition root");
  assert.deepEqual(record.changedPaths, ["apps/api/src/main.ts"]);
  assert.equal(record.occurredAt, OCCURRED_AT);
  laneEventRecordSchema.parse(changes[1]?.event);

  // The same stored instant the append reported, from a second read of the table.
  assert.equal(record.recordedAt, appendedStamp(firstAppended));
  assert.equal(changes[1]?.event.recordedAt, appendedStamp(secondAppended));
});

test("changedAfter's boundary is the stored microsecond, exclusive on both sides of it", {
  skip: SKIP_REASON,
}, async () => {
  const scope = await seedLane();
  const envelope = envelopeFor({ runId: randomUUID() as RunId, runSequence: 1 });
  assert.equal((await ports().laneEvents.append({ ...scope, envelope }))?.status, "appended");

  const { stamp, older } = await stampOf(scope, envelope.eventId);

  // `after` is the watermark a caller holds once it has seen the row. `>` excludes
  // it; a `>=` — the mistake this assertion exists for — returns it.
  assert.deepEqual(
    await ports().laneEvents.changedAfter({
      workspaceId: scope.workspaceId,
      after: stamp,
      limit: 10,
    }),
    [],
    "the boundary row itself is not a change",
  );

  // One microsecond older the same row comes back, so the empty answer above is
  // the boundary and not a read that returns nothing for any watermark.
  assert.deepEqual(
    (
      await ports().laneEvents.changedAfter({
        workspaceId: scope.workspaceId,
        after: older,
        limit: 10,
      })
    ).map((change) => change.event.eventId),
    [envelope.eventId],
  );

  // THE OTHER HALF OF THE BOUNDARY, and a finding rather than a proof: the string
  // a caller can actually hold is millisecond-precise, and the stored instant is
  // not. `stamp` above has microseconds, and the contract cannot carry them —
  // `isoTimestampSchema` allows at most three fractional digits, and `toRecord`
  // renders a JS `Date` anyway — so `realtime-stream.ts:248` sets its watermark to
  // the stored `recorded_at` floored to the millisecond. For any row whose
  // sub-millisecond part is not zero, that watermark is strictly older than the
  // row it came from, and the next poll announces that row again. The row below is
  // stored by SQL so its microseconds are a known value instead of whatever the
  // clock read; the two reads then differ by exactly the truncation.
  assert.equal(
    isoTimestampSchema.safeParse(stamp).success,
    false,
    "the stored microsecond stamp is not representable in the contract's timestamp",
  );

  const overlap = await seedLane();
  const storedMicroseconds = "2026-10-24T16:00:00.123456Z";
  const overlapEvent = await insertStoredEvent(overlap, {
    laneSequence: 1,
    recordedAt: storedMicroseconds,
    detail: "the overlap probe row",
  });

  assert.deepEqual(
    await ports().laneEvents.changedAfter({
      workspaceId: overlap.workspaceId,
      after: storedMicroseconds,
      limit: 10,
    }),
    [],
    "the exclusive boundary holds at the exact stored instant",
  );

  assert.deepEqual(
    (
      await ports().laneEvents.changedAfter({
        workspaceId: overlap.workspaceId,
        after: "2026-10-24T16:00:00.123Z",
        limit: 10,
      })
    ).map((change) => [change.event.eventId, change.event.recordedAt]),
    [[overlapEvent, "2026-10-24T16:00:00.123Z"]],
    "a millisecond watermark never catches a microsecond row, so the newest row repeats every poll",
  );
});

test("changedAfter orders by recorded_at, then lane_id, then lane_sequence", {
  skip: SKIP_REASON,
}, async () => {
  const workspace = await seedWorkspace();
  const low = await addLane(workspace, LOW_LANE);
  const high = await addLane(workspace, HIGH_LANE);

  const t1 = "2026-10-24T16:00:01.000000Z";
  const t2 = "2026-10-24T16:00:02.000000Z";
  const t3 = "2026-10-24T16:00:03.000000Z";

  // Stored in an order that contradicts the answer. `occurred_at` is
  // `OCCURRED_AT` for every row, so a read that ordered by the producer's clock
  // instead of `recorded_at` falls through to the lane keys and reports the wrong
  // page. Every row is inserted with the same envelope shape on purpose: the only
  // differences are the three keys the order is made of.
  const t2LaterSequence = await insertStoredEvent(low, {
    laneSequence: 3,
    recordedAt: t2,
    detail: "the ordering probe, stored first of two tied rows",
  });
  const t2EarlierSequence = await insertStoredEvent(low, {
    laneSequence: 2,
    recordedAt: t2,
    detail: "the ordering probe, stored second of two tied rows",
  });
  const t1HighLaneLateSequence = await insertStoredEvent(high, {
    laneSequence: 1,
    recordedAt: t1,
    detail: "the ordering probe, high lane, first tie group",
  });
  const t1LowLaneEarlyStamp = await insertStoredEvent(low, {
    laneSequence: 4,
    recordedAt: t1,
    detail: "the ordering probe, low lane, first tie group",
  });
  const t3LowLane = await insertStoredEvent(low, {
    laneSequence: 5,
    recordedAt: t3,
    detail: "the ordering probe, low lane, last tie group",
  });
  const t3HighLane = await insertStoredEvent(high, {
    laneSequence: 2,
    recordedAt: t3,
    detail: "the ordering probe, high lane, last tie group",
  });

  const changes = await ports().laneEvents.changedAfter({
    workspaceId: workspace.workspaceId,
    after: BEFORE_FIXTURE_EVENTS,
    limit: 10,
  });

  assert.deepEqual(
    changes.map((change) => [change.laneId, change.event.laneSequence, change.event.eventId]),
    [
      // t1, oldest: the LOW lane first even though its row has the HIGHER
      // `lane_sequence` — that is what `lane_id asc` before `lane_sequence asc`
      // buys. Measured: dropping the second key, or swapping it with the third,
      // both return [HIGH 1, LOW 4] here, so the swap and the omission are the
      // same visible failure.
      [LOW_LANE, 4, t1LowLaneEarlyStamp],
      [HIGH_LANE, 1, t1HighLaneLateSequence],
      // t2, same lane and the same instant: `lane_sequence asc`, which is the
      // opposite of the order these two rows were stored in. This pair is the one
      // assertion here that pins the declared total order without catching every
      // mutant. Measured against this fixture: the same key written `desc` flips
      // it, but removing the key entirely answers the same way on six running
      // reads — Postgres defines no order for rows equal on every preceding key,
      // and here that unspecified order happens to be the stored one. The pair is
      // kept because it is what the SQL declares, not because it discriminates.
      [LOW_LANE, 2, t2EarlierSequence],
      [LOW_LANE, 3, t2LaterSequence],
      // t3, newest: `lane_id` again, and after the two earlier groups rather than
      // wherever insertion or `lane_sequence` would have put them.
      [LOW_LANE, 5, t3LowLane],
      [HIGH_LANE, 2, t3HighLane],
    ],
  );
});

test("changedAfter never returns another workspace's events", {
  skip: SKIP_REASON,
}, async () => {
  const workspaceA = await seedLane();
  const workspaceB = await seedLane();
  const runA = randomUUID() as RunId;
  const a1 = envelopeFor({ runId: runA, runSequence: 1 });
  const a2 = envelopeFor({ runId: runA, runSequence: 2 });
  const b1 = envelopeFor({ runId: randomUUID() as RunId, runSequence: 1 });

  assert.equal(
    (await ports().laneEvents.append({ ...workspaceA, envelope: a1 }))?.status,
    "appended",
  );
  assert.equal(
    (await ports().laneEvents.append({ ...workspaceA, envelope: a2 }))?.status,
    "appended",
  );
  assert.equal(
    (await ports().laneEvents.append({ ...workspaceB, envelope: b1 }))?.status,
    "appended",
  );

  const fromA = await ports().laneEvents.changedAfter({
    workspaceId: workspaceA.workspaceId,
    after: BEFORE_FIXTURE_EVENTS,
    limit: 50,
  });

  // Exactly two rows, in A's own order: the count is what catches a join that
  // fans out, and the absence of `b1` is the scope.
  assert.deepEqual(
    fromA.map((change) => [change.laneId, change.event.laneSequence, change.event.eventId]),
    [
      [workspaceA.laneId, 1, a1.eventId],
      [workspaceA.laneId, 2, a2.eventId],
    ],
  );

  // The mirror image: the same call with B's id returns B's one row and neither of
  // A's. Without it, "only A's rows" would also be satisfied by a read that served
  // one tenant whatever it was asked for.
  const fromB = await ports().laneEvents.changedAfter({
    workspaceId: workspaceB.workspaceId,
    after: BEFORE_FIXTURE_EVENTS,
    limit: 50,
  });
  assert.deepEqual(
    fromB.map((change) => change.event.eventId),
    [b1.eventId],
  );

  // WHAT THIS ONE CANNOT TELL APART, stated rather than glossed. Measured by
  // running the mutated SQL against the same fixture shape in a scratch schema:
  // dropping `e.workspace_id = $1` — on its own, or together with the join's
  // `l.workspace_id`, leaving only RLS — answers with exactly the rows the honest
  // query answers with, because migration 0015's forced row-level security is the
  // second lock and the tenant context is what holds it. What the test does catch
  // is the composed failure `postgres-lane-events.ts:203-205` names, and that one
  // is caught hard: the same query run with no workspace context, or A's id inside
  // B's context, returns zero rows, so both assertions above fail rather than
  // quietly serving an empty page.
  assert.equal(
    fromA.some((change) => change.event.eventId === b1.eventId),
    false,
  );
});

test("changedAfter honours limit and returns the oldest rows, not an arbitrary page", {
  skip: SKIP_REASON,
}, async () => {
  const scope = await seedLane();

  // Five rows in one lane whose `recorded_at` order contradicts both the order
  // they were stored in and their own `lane_sequence`. Measured mutants this shape
  // catches: a `limit` that is bound but not honoured returns all five where two
  // are asked for, and a page cut by `lane_sequence` instead of `recorded_at`
  // returns the two first stored rather than the two oldest.
  const thirdOldest = await insertStoredEvent(scope, {
    laneSequence: 1,
    recordedAt: "2026-10-24T16:00:03.000000Z",
    detail: "the limit probe, stored first, third oldest",
  });
  const oldest = await insertStoredEvent(scope, {
    laneSequence: 2,
    recordedAt: "2026-10-24T16:00:01.000000Z",
    detail: "the limit probe, stored second, the oldest",
  });
  const newest = await insertStoredEvent(scope, {
    laneSequence: 3,
    recordedAt: "2026-10-24T16:00:05.000000Z",
    detail: "the limit probe, stored third, the newest",
  });
  const secondOldest = await insertStoredEvent(scope, {
    laneSequence: 4,
    recordedAt: "2026-10-24T16:00:02.000000Z",
    detail: "the limit probe, stored fourth, second oldest",
  });
  const fourthOldest = await insertStoredEvent(scope, {
    laneSequence: 5,
    recordedAt: "2026-10-24T16:00:04.000000Z",
    detail: "the limit probe, stored fifth, fourth oldest",
  });

  const read = (limit: number) =>
    ports().laneEvents.changedAfter({
      workspaceId: scope.workspaceId,
      after: BEFORE_FIXTURE_EVENTS,
      limit,
    });

  const two = await read(2);
  assert.equal(two.length, 2, "five stored rows, a limit of two, two rows back");
  assert.deepEqual(
    two.map((change) => [change.event.laneSequence, change.event.eventId]),
    [
      [2, oldest],
      [4, secondOldest],
    ],
    "the page is the two OLDEST, not the two first stored",
  );

  assert.deepEqual(
    (await read(3)).map((change) => change.event.laneSequence),
    [2, 4, 1],
    "a limit one larger admits exactly one more row, the next oldest",
  );

  // The same read with room for everything returns all five in the order the
  // other two pages were cut from — so what truncated them is the limit, not the
  // watermark and not the tenant context.
  assert.deepEqual(
    (await read(50)).map((change) => [change.event.laneSequence, change.event.eventId]),
    [
      [2, oldest],
      [4, secondOldest],
      [1, thirdOldest],
      [5, fourthOldest],
      [3, newest],
    ],
  );
});
