import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { after, before, test } from "node:test";
import type {
  DeviceId,
  LaneId,
  SessionId,
  SnapshotId,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import { Pool } from "pg";
import { applyMigrations } from "../../../../packages/db/src/index.ts";
import { createPostgresPorts, type PostgresPorts } from "../../src/adapters/postgres.ts";
import { inWorkspace } from "../../src/adapters/postgres-context.ts";
import { createPostgresSnapshotPort } from "../../src/adapters/postgres-snapshots.ts";

/**
 * `SnapshotPort` against a real Postgres.
 *
 * WHAT THIS FILE IS FOR
 *
 * `createPostgresSnapshotPort` was written against migration 0016 and had no
 * caller: the snapshot surface was only ever proven against the in-memory
 * adapter, so "published snapshots are durable" was a claim about a table
 * nothing wrote. This file drives the port directly and reads the table back
 * through a SECOND pool, which is what a restart is. If the adapter were a stub
 * backed by a map, every assertion here would fail on the reconnect.
 *
 * The load-bearing assertions are the transitions: `review` matches only
 * `published` and `recordApply` only `reviewed`, so a retry is told from a
 * conflict by the columns the UPDATE stamped — `reviewed_by`, `applied_lane_id`
 * and `applied_result`. Those columns are read back with SQL as well as through
 * the wire: an adapter that forgot to stamp one would still answer the right
 * word from the wrong evidence.
 *
 * WHAT IT DOES NOT CLAIM
 *
 * It does not prove the route or the service's authorization — that is
 * `snapshot-routes.test.ts` and `snapshots.test.ts`. It does not prove that the
 * local producer publishes anything: nothing on the extension side calls the
 * route yet. And the two concurrent-writer races are argued from the SQL, not
 * raced here.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = !DATABASE_URL && "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../../packages/db/migrations");

const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const START = "2026-10-31T00:00:00.000Z";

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

before(async () => {
  if (DATABASE_URL === undefined) {
    return;
  }
  // A uniquely named schema per run: the whole file works inside it and drops
  // it afterwards, so nothing outlives the test.
  schema = `api_snapshots_${randomUUID().replaceAll("-", "")}`;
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

type Scope = {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly laneId: LaneId;
  readonly targetLaneId: LaneId;
  readonly thirdLaneId: LaneId;
  readonly actorId: UserId;
  readonly reviewerId: UserId;
  readonly deviceId: DeviceId;
};

const seed = async (): Promise<Scope> => {
  const actorId = randomUUID() as UserId;
  // A second user, because `reviewed_by` references `users`: the retry that
  // returns `duplicate` and the second reviewer that gets `already_reviewed`
  // are only distinguishable when two people exist.
  const reviewerId = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  const deviceId = randomUUID() as DeviceId;
  for (const [id, name] of [
    [actorId, "Snapshot Author"],
    [reviewerId, "Snapshot Reviewer"],
  ] as const) {
    await db().query("insert into users (id, email, display_name) values ($1, $2, $3)", [
      id,
      `${id}@example.test`,
      name,
    ]);
  }
  await db().query("insert into workspaces (id, name, owner_user_id) values ($1, $2, $3)", [
    workspaceId,
    "Snapshot Workspace",
    actorId,
  ]);
  // `devices` carries four NOT NULL credential columns from migration 0003, so a
  // four-column insert is refused with 23502. `workspace_id` and `role` are
  // named for a realistic row (0006 dropped their NOT NULL); the hashes are
  // random because each is uniquely indexed, and nothing here authenticates.
  await db().query(
    `insert into devices
       (id, user_id, workspace_id, role, label, platform,
        access_token_hash, refresh_hash, access_expires_at, refresh_expires_at)
     values ($1, $2, $3, 'owner', $4, $5, $6, $7, $8, $8)`,
    [
      deviceId,
      actorId,
      workspaceId,
      "Snapshot Device",
      "test",
      randomUUID().replaceAll("-", "").repeat(2),
      randomUUID().replaceAll("-", "").repeat(2),
      "2027-01-01T00:00:00.000Z",
    ],
  );
  const sessionId = randomUUID() as SessionId;
  const { sessions, lanes } = ports().collaboration;
  await sessions.createSession(
    {
      sessionId,
      workspaceId,
      goal: "publish a snapshot",
      baseCommit: BASE_COMMIT,
      state: "open",
      createdBy: actorId,
      createdAt: START,
    },
    {
      sessionId,
      workspaceId,
      userId: actorId,
      joinedAsRole: "owner",
      joinedAt: START,
    },
  );
  const laneId = randomUUID() as LaneId;
  const targetLaneId = randomUUID() as LaneId;
  const thirdLaneId = randomUUID() as LaneId;
  for (const id of [laneId, targetLaneId, thirdLaneId]) {
    await lanes.saveLane({
      laneId: id,
      workspaceId,
      sessionId,
      actorId,
      providerId: "opencode",
      capabilities: {
        structuredEvents: true,
        approvals: true,
        cancellation: true,
        resume: false,
        hooks: false,
        modelSelection: true,
        transcriptExport: true,
        localOnly: true,
        memoryContext: true,
        structuredMemoryProposals: false,
      },
      agentStatus: "idle",
      coordinationState: "active",
      joinedAt: START,
    });
  }
  return {
    workspaceId,
    sessionId,
    laneId,
    targetLaneId,
    thirdLaneId,
    actorId,
    reviewerId,
    deviceId,
  };
};

const publication = (scope: Scope, overrides: Record<string, unknown> = {}) => ({
  snapshotId: randomUUID() as SnapshotId,
  workspaceId: scope.workspaceId,
  sessionId: scope.sessionId,
  laneId: scope.laneId,
  baseCommit: BASE_COMMIT,
  commit: randomUUID().replaceAll("-", "").padEnd(40, "0").slice(0, 40),
  tree: randomUUID().replaceAll("-", "").padEnd(40, "0").slice(0, 40),
  ref: "refs/cosession/session/lane/snapshot",
  authorId: scope.actorId,
  deviceId: scope.deviceId,
  idempotencyKey: `publish-${randomUUID()}`,
  createdAt: START,
  state: "published" as const,
  reviewedBy: null,
  appliedLaneId: null,
  appliedResult: null,
  resolvedAt: null,
  ...overrides,
});

test("a published row survives a second pool", { skip: SKIP_REASON }, async () => {
  const scope = await seed();
  const port = createPostgresSnapshotPort(db());
  const snapshot = publication(scope);
  await port.publish({ metadata: snapshot as never });

  // A second pool is a restart: a map-backed stub cannot pass this. It carries
  // the same `search_path` as the suite's pool — a bare connection string would
  // look at `public` and prove nothing about this schema — and it is ended,
  // because an idle client keeps the runner's event loop alive.
  const fresh = new Pool({ connectionString: DATABASE_URL, options: `-c search_path=${schema}` });
  try {
    const restarted = createPostgresSnapshotPort(fresh);
    const found = await restarted.find({
      workspaceId: scope.workspaceId,
      laneId: scope.laneId,
      snapshotId: snapshot.snapshotId,
    });
    assert.deepEqual(found, snapshot);
  } finally {
    await fresh.end();
  }
});

test("list is this lane's page, newest first, bounded by the limit", {
  skip: SKIP_REASON,
}, async () => {
  const scope = await seed();
  const port = createPostgresSnapshotPort(db());
  const earliest = publication(scope, { createdAt: "2026-10-31T00:00:00.000Z" });
  const middle = publication(scope, { createdAt: "2026-10-31T00:00:00.500Z" });
  const latest = publication(scope, { createdAt: "2026-10-31T00:00:02.000Z" });
  for (const snapshot of [middle, earliest, latest]) {
    await port.publish({ metadata: snapshot as never });
  }
  const otherLane = publication(scope, { laneId: scope.targetLaneId });
  const stored = await port.publish({ metadata: otherLane as never });
  assert.equal(stored?.status, "stored");

  const page = await port.list({
    workspaceId: scope.workspaceId,
    laneId: scope.laneId,
    limit: 10,
  });
  assert.deepEqual(
    page.map((row) => row.snapshotId),
    [latest.snapshotId, middle.snapshotId, earliest.snapshotId],
  );

  const bounded = await port.list({
    workspaceId: scope.workspaceId,
    laneId: scope.laneId,
    limit: 2,
  });
  assert.deepEqual(
    bounded.map((row) => row.snapshotId),
    [latest.snapshotId, middle.snapshotId],
  );
});

test("two rows stamped in the same instant are ordered by id", { skip: SKIP_REASON }, async () => {
  const scope = await seed();
  const port = createPostgresSnapshotPort(db());
  const at = "2026-10-31T00:00:03.000Z";
  const first = publication(scope, { createdAt: at });
  const second = publication(scope, { createdAt: at });
  await port.publish({ metadata: first as never });
  await port.publish({ metadata: second as never });

  const page = await port.list({
    workspaceId: scope.workspaceId,
    laneId: scope.laneId,
    limit: 2,
  });
  const expected = [first.snapshotId, second.snapshotId].sort().reverse();
  assert.deepEqual(
    page.map((row) => row.snapshotId),
    expected,
  );
});

test("a retry returns the original row and a changed body is a conflict", {
  skip: SKIP_REASON,
}, async () => {
  const scope = await seed();
  const port = createPostgresSnapshotPort(db());
  const snapshot = publication(scope);
  const first = await port.publish({ metadata: snapshot as never });
  const second = await port.publish({ metadata: snapshot as never });
  assert.deepEqual(first, { status: "stored", snapshot });
  assert.deepEqual(second, { status: "duplicate", snapshot });

  const reused = await port.publish({
    metadata: publication(scope, {
      idempotencyKey: snapshot.idempotencyKey,
      commit: "f".repeat(40),
    }) as never,
  });
  assert.deepEqual(reused, { status: "conflict", reason: "idempotency_key_reused" });
});

test("a publish retry after the review is still the same publication", {
  skip: SKIP_REASON,
}, async () => {
  const scope = await seed();
  const port = createPostgresSnapshotPort(db());
  const snapshot = publication(scope);
  await port.publish({ metadata: snapshot as never });
  await port.review({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    laneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    reviewerId: scope.reviewerId,
  });
  const retry = await port.publish({ metadata: snapshot as never });
  assert.equal(retry?.status, "duplicate");
  assert.equal(retry?.status === "duplicate" ? retry.snapshot.state : "", "reviewed");
});

test("a snapshot id already held in another lane is a conflict", {
  skip: SKIP_REASON,
}, async () => {
  const scope = await seed();
  const port = createPostgresSnapshotPort(db());
  const snapshot = publication(scope);
  await port.publish({ metadata: snapshot as never });
  const reused = await port.publish({
    metadata: publication(scope, {
      snapshotId: snapshot.snapshotId,
      laneId: scope.targetLaneId,
    }) as never,
  });
  assert.deepEqual(reused, { status: "conflict", reason: "snapshot_id_reused" });
});

test("review and apply are conditional transitions", { skip: SKIP_REASON }, async () => {
  const scope = await seed();
  const port = createPostgresSnapshotPort(db());
  const snapshot = publication(scope);
  await port.publish({ metadata: snapshot as never });

  const early = await port.recordApply({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    sourceLaneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    targetLaneId: scope.targetLaneId,
    resultCode: "ok",
    conflictedPaths: [],
  });
  assert.deepEqual(early, { status: "conflict", reason: "not_reviewed" });

  const reviewed = await port.review({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    laneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    reviewerId: scope.reviewerId,
  });
  assert.equal(reviewed?.status, "reviewed");

  // Read the columns directly: the contract cannot see the reviewer, and a
  // transition that forgot to stamp it must fail here.
  const row = await inWorkspace(db(), scope.workspaceId, async (client) => {
    const result = await client.query<{ reviewed_by: string; state: string }>(
      "select reviewed_by, state from snapshots where id = $1",
      [snapshot.snapshotId],
    );
    return result.rows[0];
  });
  assert.equal(row?.state, "reviewed");
  assert.equal(row?.reviewed_by, scope.reviewerId);

  // The same reviewer retrying is the idempotent case; a second person meeting
  // the reviewed row is the conflict the contract names. Both need the stamped
  // reviewer, which is why the adapter reads it back.
  const again = await port.review({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    laneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    reviewerId: scope.reviewerId,
  });
  assert.equal(again?.status, "duplicate");

  const someoneElse = await port.review({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    laneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    reviewerId: scope.actorId,
  });
  assert.deepEqual(someoneElse, { status: "conflict", reason: "already_reviewed" });

  const applied = await port.recordApply({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    sourceLaneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    targetLaneId: scope.targetLaneId,
    resultCode: "conflicted",
    conflictedPaths: ["docs/gate.txt"],
  });
  assert.equal(applied?.status, "recorded");
  assert.equal(applied?.status === "recorded" ? applied.snapshot.state : "", "conflicted");

  const evidence = await inWorkspace(db(), scope.workspaceId, async (client) => {
    const result = await client.query<{ applied_lane_id: string; applied_result: string }>(
      "select applied_lane_id, applied_result from snapshots where id = $1",
      [snapshot.snapshotId],
    );
    return result.rows[0];
  });
  assert.equal(evidence?.applied_lane_id, scope.targetLaneId);
  assert.equal(evidence?.applied_result, "conflicted");

  const retry = await port.recordApply({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    sourceLaneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    targetLaneId: scope.targetLaneId,
    resultCode: "conflicted",
    conflictedPaths: ["docs/gate.txt"],
  });
  assert.equal(retry?.status, "duplicate");

  // A different target is not the same apply, even though the state already
  // holds an answer.
  const elsewhere = await port.recordApply({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    sourceLaneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    targetLaneId: scope.thirdLaneId,
    resultCode: "conflicted",
    conflictedPaths: [],
  });
  assert.deepEqual(elsewhere, { status: "conflict", reason: "already_applied" });
});

test("an apply naming another session is not found", { skip: SKIP_REASON }, async () => {
  const scope = await seed();
  const port = createPostgresSnapshotPort(db());
  const snapshot = publication(scope);
  await port.publish({ metadata: snapshot as never });
  const reviewed = await port.review({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    laneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    reviewerId: scope.reviewerId,
  });
  assert.equal(reviewed?.status, "reviewed");

  const wrongSession = await port.recordApply({
    workspaceId: scope.workspaceId,
    sessionId: randomUUID() as SessionId,
    sourceLaneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    targetLaneId: scope.targetLaneId,
    resultCode: "ok",
    conflictedPaths: [],
  });
  assert.equal(wrongSession, undefined);
});

test("a review naming another session is not found", { skip: SKIP_REASON }, async () => {
  const scope = await seed();
  const port = createPostgresSnapshotPort(db());
  const snapshot = publication(scope);
  await port.publish({ metadata: snapshot as never });

  // The row is in `scope.sessionId`; a review that names another session must
  // not find it, and must not move it.
  const wrongSession = await port.review({
    workspaceId: scope.workspaceId,
    sessionId: randomUUID() as SessionId,
    laneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    reviewerId: scope.reviewerId,
  });
  assert.equal(wrongSession, undefined);

  const reviewed = await port.review({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    laneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    reviewerId: scope.reviewerId,
  });
  assert.equal(reviewed?.status, "reviewed");
});

test("an ok apply records the applied state with its evidence", { skip: SKIP_REASON }, async () => {
  const scope = await seed();
  const port = createPostgresSnapshotPort(db());
  const snapshot = publication(scope);
  await port.publish({ metadata: snapshot as never });
  await port.review({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    laneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    reviewerId: scope.reviewerId,
  });

  const applied = await port.recordApply({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    sourceLaneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    targetLaneId: scope.targetLaneId,
    resultCode: "ok",
    conflictedPaths: [],
  });
  assert.equal(applied?.status, "recorded");
  assert.equal(applied?.status === "recorded" ? applied.snapshot.state : "", "applied");

  const evidence = await inWorkspace(db(), scope.workspaceId, async (client) => {
    const result = await client.query<{ applied_lane_id: string; applied_result: string }>(
      "select applied_lane_id, applied_result from snapshots where id = $1",
      [snapshot.snapshotId],
    );
    return result.rows[0];
  });
  assert.equal(evidence?.applied_lane_id, scope.targetLaneId);
  assert.equal(evidence?.applied_result, "ok");
});

test("a review and an apply come back with their evidence", { skip: SKIP_REASON }, async () => {
  // The read used to answer `state` and nothing else, which made "applied to my
  // lane" and "applied elsewhere" the same row on the surface. These are the
  // three columns 0016 stores and the wire used to drop.
  const scope = await seed();
  const port = createPostgresSnapshotPort(db());
  const snapshot = publication(scope);
  await port.publish({ metadata: snapshot as never });

  const reviewed = await port.review({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    laneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    reviewerId: scope.reviewerId,
  });
  assert.equal(reviewed?.status, "reviewed");
  assert.equal(
    reviewed?.status === "reviewed" ? reviewed.snapshot.reviewedBy : "",
    scope.reviewerId,
  );
  // A publish carries none of the evidence, and says so rather than omitting it.
  assert.equal(reviewed?.status === "reviewed" ? reviewed.snapshot.appliedLaneId : "", null);
  assert.equal(reviewed?.status === "reviewed" ? reviewed.snapshot.appliedResult : "", null);

  const applied = await port.recordApply({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    sourceLaneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    targetLaneId: scope.targetLaneId,
    resultCode: "ok",
    conflictedPaths: [],
  });
  assert.equal(applied?.status, "recorded");
  assert.equal(
    applied?.status === "recorded" ? applied.snapshot.appliedLaneId : "",
    scope.targetLaneId,
  );
  assert.equal(applied?.status === "recorded" ? applied.snapshot.appliedResult : "", "ok");
  assert.equal(applied?.status === "recorded" ? applied.snapshot.reviewedBy : "", scope.reviewerId);
});

test("a lane in another workspace cannot publish into this one", {
  skip: SKIP_REASON,
}, async () => {
  const scope = await seed();
  const other = await seed();
  const port = createPostgresSnapshotPort(db());
  const result = await port.publish({
    metadata: publication(other, { workspaceId: scope.workspaceId }) as never,
  });
  assert.equal(result, undefined);
});

test("a published row cannot carry apply evidence", { skip: SKIP_REASON }, async () => {
  const scope = await seed();
  const port = createPostgresSnapshotPort(db());
  const snapshot = publication(scope);
  await port.publish({ metadata: snapshot as never });

  // The CHECK is the table's second declaration of the state machine: an
  // UPDATE that stamps apply evidence on a published row is refused by the
  // database, not only by the adapter's conditional UPDATE. 23514 is
  // `check_violation`.
  await assert.rejects(
    inWorkspace(db(), scope.workspaceId, async (client) => {
      await client.query("update snapshots set applied_lane_id = $2 where id = $1", [
        snapshot.snapshotId,
        scope.targetLaneId,
      ]);
    }),
    (error: unknown) => (error as { code?: string }).code === "23514",
  );
});

test("a conflict is settled once, and the timestamp is the record", {
  skip: SKIP_REASON,
}, async () => {
  // 0017 adds `resolved_at` because a conflicted row used to be terminal: the
  // person resolved the files, committed, and the row went on claiming a
  // conflict nothing could clear. This is that transition against real SQL.
  const scope = await seed();
  const port = createPostgresSnapshotPort(db());
  const snapshot = publication(scope);
  await port.publish({ metadata: snapshot as never });
  await port.review({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    laneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    reviewerId: scope.reviewerId,
  });
  const applied = await port.recordApply({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    sourceLaneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    targetLaneId: scope.targetLaneId,
    resultCode: "conflicted",
    conflictedPaths: ["src/a.ts"],
  });
  assert.equal(applied?.status, "recorded");
  assert.equal(applied?.status === "recorded" ? applied.snapshot.resolvedAt : "set", null);

  const resolved = await port.resolve({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    sourceLaneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    targetLaneId: scope.targetLaneId,
  });
  assert.equal(resolved?.status, "resolved");
  const first = resolved?.status === "resolved" ? resolved.snapshot.resolvedAt : null;
  assert.ok(first !== null);
  // The state is unchanged; the resolution is the second fact about it.
  assert.equal(resolved?.status === "resolved" ? resolved.snapshot.state : "", "conflicted");

  // A retry reads the record back rather than restamping it: `resolved_at is
  // null` is in the WHERE clause, so the second UPDATE matches nothing and the
  // answer is the row the first caller wrote.
  const retry = await port.resolve({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    sourceLaneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    targetLaneId: scope.targetLaneId,
  });
  assert.equal(retry?.status, "duplicate");
  assert.equal(retry?.status === "duplicate" ? retry.snapshot.resolvedAt : "moved", first);
});

test("the database refuses a resolution on a row that never conflicted", {
  skip: SKIP_REASON,
}, async () => {
  // The CHECK is the second declaration: a hand-written UPDATE that stamps a
  // resolution on an applied row must fail loudly, not leave a row whose
  // evidence contradicts its state. Asserting the constraint fires is the only
  // way to know the migration is doing anything.
  const scope = await seed();
  const port = createPostgresSnapshotPort(db());
  const snapshot = publication(scope);
  await port.publish({ metadata: snapshot as never });
  await port.review({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    laneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    reviewerId: scope.reviewerId,
  });
  await port.recordApply({
    workspaceId: scope.workspaceId,
    sessionId: scope.sessionId,
    sourceLaneId: scope.laneId,
    snapshotId: snapshot.snapshotId,
    targetLaneId: scope.targetLaneId,
    resultCode: "ok",
    conflictedPaths: [],
  });

  const client = await db().connect();
  try {
    // The context first, or row-level security hides the row and the UPDATE
    // matches nothing — which would make this test pass for the worst reason:
    // no constraint fires because no row was touched.
    await client.query("begin");
    await client.query("select set_config('codehaven.workspace_id', $1, true)", [
      scope.workspaceId,
    ]);
    await assert.rejects(
      client.query(
        `update snapshots set resolved_at = now()
          where workspace_id = $1 and id = $2`,
        [scope.workspaceId, snapshot.snapshotId],
      ),
      /snapshots_resolved_only_after_conflict/,
    );
    await client.query("rollback");
  } finally {
    client.release();
  }
});
