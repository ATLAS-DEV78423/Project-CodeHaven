import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { after, before, test } from "node:test";
import type { UserId, WorkspaceId } from "@codehaven/contracts";
import { Pool, type PoolClient } from "pg";
import { applyMigrations } from "../../../../packages/db/src/index.ts";
import { createPostgresPorts, type PostgresPorts } from "../../src/adapters/postgres.ts";

/**
 * The outbox claim protocol, against a real Postgres.
 *
 * Two drains over one queue is the case this file exists for. With one process a
 * claim and a plain read are indistinguishable, which is why `outbox_events`
 * carried no claim protocol until 0018 — and why a test that only ever runs one
 * drain would pass against the defect it is meant to catch.
 *
 * What is asserted here, and what each assertion is for:
 *
 * - Two concurrent claims take disjoint batches. A plain `select` would hand all
 *   six rows to both, and the event would be delivered twice. Disjointness, not
 *   contention: see the lock-holder test for the half this one cannot see.
 * - A row another transaction holds is skipped rather than waited for. This is
 *   the only test here that depends on `for update skip locked` rather than on
 *   how the pool happened to schedule two calls.
 * - A leased row is invisible until the lease expires, and then it comes back
 *   with no process having to notice the consumer died.
 * - A row `markFailed` moved to `'failed'` is claimable again once its
 *   `available_at` passes. This is the assertion the old code could not pass:
 *   a drain that asked for `'pending'` alone never saw a failed row again, so
 *   the backoff was a column nothing read.
 * - A delivered row is never claimed, and its lease is cleared rather than left
 *   behind.
 * - An abandoned row is terminal and carries the code that killed it.
 *
 * The schema is per-run and dropped afterwards, exactly as
 * `postgres-ports-live.test.ts` does it: the live suites run concurrently, and a
 * shared `public` schema would let them see each other's rows.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = !DATABASE_URL && "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../../packages/db/migrations");

let pool: Pool | undefined;
let schema: string | undefined;
let ports: PostgresPorts;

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

before(async () => {
  if (DATABASE_URL === undefined) {
    return;
  }
  schema = `api_outbox_${randomUUID().replaceAll("-", "")}`;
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
  ports = createPostgresPorts({ pool: db() });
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

/** The owner of each workspace this file seeded, so an event has an actor. */
const owners = new Map<WorkspaceId, UserId>();
/** The next `workspace_sequence` for each workspace. */
const sequences = new Map<WorkspaceId, number>();

/** A user, a workspace and the owner's membership — the minimum the tables need. */
const seedWorkspace = async (): Promise<WorkspaceId> => {
  const userId = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await db().query("insert into users (id, email, display_name) values ($1, $2, $3)", [
    userId,
    `${userId}@example.test`,
    "Outbox Test",
  ]);
  await db().query("insert into workspaces (id, name, owner_user_id) values ($1, $2, $3)", [
    workspaceId,
    "Outbox Workspace",
    userId,
  ]);
  await inWorkspace(workspaceId, (client) =>
    client.query(
      `insert into memberships (id, workspace_id, user_id, role)
       values ($1, $2, $3, 'owner')`,
      [randomUUID(), workspaceId, userId],
    ),
  );
  owners.set(workspaceId, userId);
  sequences.set(workspaceId, 0);
  return workspaceId;
};

/** `count` queued events, each due now. Returns the outbox ids, in insert order. */
const seedEvents = async (workspaceId: WorkspaceId, count: number): Promise<string[]> => {
  const actorId = owners.get(workspaceId);
  if (actorId === undefined) {
    throw new Error("seedEvents needs a workspace from seedWorkspace");
  }
  const outboxIds: string[] = [];
  await inWorkspace(workspaceId, async (client) => {
    for (let index = 0; index < count; index += 1) {
      const eventId = randomUUID();
      const outboxId = randomUUID();
      const sequence = (sequences.get(workspaceId) ?? 0) + 1;
      sequences.set(workspaceId, sequence);
      await client.query(
        `insert into activity_events (id, workspace_id, actor_id, type, schema_version,
                                      workspace_sequence, occurred_at, recorded_at)
         values ($1, $2, $3, 'session.update', 1, $4, now(), now())`,
        [eventId, workspaceId, actorId, sequence],
      );
      await client.query(
        `insert into outbox_events (id, workspace_id, event_id, status, attempts, available_at, created_at)
         values ($1, $2, $3, 'pending', 0, now(), now())`,
        [outboxId, workspaceId, eventId],
      );
      outboxIds.push(outboxId);
    }
  });
  return outboxIds;
};

const inAMinute = (): string => new Date(Date.now() + 60_000).toISOString();
const now = (): string => new Date().toISOString();

/**
 * Move a column the way time would.
 *
 * Under the tenant context, because `outbox_events` is policed: a bare
 * `update outbox_events ...` on the pool matches zero rows for a non-superuser
 * role, and the assertion after it would then fail for a reason that has nothing
 * to do with the claim.
 */
const rewind = async (workspaceId: WorkspaceId, statement: string): Promise<void> => {
  await inWorkspace(workspaceId, (client) => client.query(statement));
};

test("two drains take disjoint batches", {
  skip: SKIP_REASON,
}, async () => {
  const workspaceId = await seedWorkspace();
  await seedEvents(workspaceId, 6);

  const [first, second] = await Promise.all([
    ports.activity.claimPending(workspaceId, 3, inAMinute()),
    ports.activity.claimPending(workspaceId, 3, inAMinute()),
  ]);

  const claimed = [...first, ...second].map((row) => row.outboxId);
  // Six rows, two claims of three, and no row in both. A plain read would have
  // handed all six to both.
  assert.equal(claimed.length, 6);
  assert.equal(new Set(claimed).size, 6);
});

/**
 * The contention proof the two `Promise.all` claims above are not.
 *
 * Those two return six distinct ids whether or not they overlapped: run them
 * against a pool of one connection and they serialise, and the assertion still
 * holds. A disjoint result is also what a plain serial read-then-update
 * produces. So they prove the claim is exclusive, not that it is concurrent.
 *
 * This test does not depend on the pool's scheduling at all. A second
 * transaction holds real row locks for as long as it lives, so the claim either
 * steps over them (`for update skip locked`) or waits on them. The failure it
 * catches is a hang, which is why the timeout is part of the assertion and not
 * a convenience — remove it and the test stops failing, it starts hanging.
 */
test("a row another transaction holds is skipped, not waited for", {
  skip: SKIP_REASON,
}, async () => {
  const workspaceId = await seedWorkspace();
  await seedEvents(workspaceId, 6);

  // A separate client, holding a real row lock. Unlike two `Promise.all`
  // claims, the lock is held for as long as this transaction lives.
  const holder = await db().connect();
  try {
    await holder.query("begin");
    // The tenant setting, or `outbox_events`' policies match nothing and the
    // `for update` locks no rows — the same trap the rewind helper exists for.
    await holder.query("select set_config('codehaven.workspace_id', $1, true)", [workspaceId]);
    const locked = await holder.query<{ id: string }>(
      `select id from outbox_events
        where workspace_id = $1
        order by available_at, id
        limit 3
          for update`,
      [workspaceId],
    );
    const held = locked.rows.map((row) => row.id);
    assert.equal(held.length, 3);

    // A timeout, because the failure this test exists to catch is a hang: with
    // `for update` instead of `for update skip locked`, the claim waits on the
    // holder and never returns. The timer is cleared so a passing run does not
    // leave two seconds of pending work behind.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const claimed = await Promise.race([
      ports.activity.claimPending(workspaceId, 3, inAMinute()),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("claimPending waited on a locked row")), 2_000);
      }),
    ]).finally(() => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    });

    assert.equal(claimed.length, 3);
    for (const row of claimed) {
      assert.equal(held.includes(row.outboxId), false, "a locked row must be skipped");
    }
  } finally {
    await holder.query("rollback");
    holder.release();
  }
});

test("a claimed row is invisible until its lease expires", {
  skip: SKIP_REASON,
}, async () => {
  const workspaceId = await seedWorkspace();
  await seedEvents(workspaceId, 1);

  const first = await ports.activity.claimPending(workspaceId, 1, inAMinute());
  assert.equal(first.length, 1);
  // Still leased: a second drain must not take it, or the event is delivered
  // twice while the first consumer is still working.
  assert.deepEqual(await ports.activity.claimPending(workspaceId, 1, inAMinute()), []);

  // Expire the lease the way a crashed consumer's does: by time passing, with
  // no process having to notice it died.
  await rewind(workspaceId, "update outbox_events set claimed_until = now() - interval '1 second'");
  const again = await ports.activity.claimPending(workspaceId, 1, inAMinute());
  assert.equal(again.length, 1);
  assert.equal(again[0]?.outboxId, first[0]?.outboxId);
});

test("a failed row is claimable again once its backoff has passed", {
  skip: SKIP_REASON,
}, async () => {
  const workspaceId = await seedWorkspace();
  const [row] = await seedEvents(workspaceId, 1);
  assert.ok(row);

  const claimed = await ports.activity.claimPending(workspaceId, 1, inAMinute());
  assert.equal(claimed.length, 1);
  await ports.activity.markFailed(workspaceId, row, "consumer_threw", inAMinute());

  // Not yet: the backoff has not passed.
  assert.deepEqual(await ports.activity.claimPending(workspaceId, 1, inAMinute()), []);

  // This is the assertion the old code could not pass. `markFailed` writes
  // status 'failed', so a drain that listed 'pending' would never see this row
  // again and the retry schedule would be decoration.
  await rewind(workspaceId, "update outbox_events set available_at = now() - interval '1 second'");
  const retried = await ports.activity.claimPending(workspaceId, 1, inAMinute());
  assert.equal(retried.length, 1);
});

test("a delivered row is never claimed, and a claimed one is released on delivery", {
  skip: SKIP_REASON,
}, async () => {
  const workspaceId = await seedWorkspace();
  const [row] = await seedEvents(workspaceId, 1);
  assert.ok(row);

  await ports.activity.claimPending(workspaceId, 1, inAMinute());
  assert.equal(await ports.activity.markDelivered(workspaceId, row, now()), true);
  // The lease is cleared, not left behind: a delivered row that still carried a
  // lease would look claimable to any query that forgot to check the status.
  const stored = await ports.activity.listOutbox(workspaceId, { status: "delivered" });
  assert.equal(stored[0]?.claimedUntil, undefined);
  assert.deepEqual(await ports.activity.claimPending(workspaceId, 1, inAMinute()), []);
});

test("an abandoned row is terminal and carries its last code", {
  skip: SKIP_REASON,
}, async () => {
  const workspaceId = await seedWorkspace();
  const [row] = await seedEvents(workspaceId, 1);
  assert.ok(row);

  assert.equal(await ports.activity.markAbandoned(workspaceId, row, "consumer_threw"), true);
  const stored = await ports.activity.listOutbox(workspaceId, { status: "abandoned" });
  assert.equal(stored[0]?.lastErrorCode, "consumer_threw");
  // Nothing claims it: a poison event must stop costing a delivery every retry.
  assert.deepEqual(await ports.activity.claimPending(workspaceId, 1, inAMinute()), []);
});
