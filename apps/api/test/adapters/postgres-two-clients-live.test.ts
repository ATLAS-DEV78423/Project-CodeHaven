import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { after, before, test } from "node:test";
import type {
  PlanStepId,
  SessionId,
  UserId,
  WorkspaceId,
  WorkspaceRole,
} from "@codehaven/contracts";
import { Pool, type PoolClient } from "pg";
import { applyMigrations } from "../../../../packages/db/src/index.ts";
import { createPostgresPorts } from "../../src/adapters/postgres.ts";
import { createAuditRecorder } from "../../src/audit.ts";
import {
  type CollaborationPlanService,
  createCollaborationPlanService,
} from "../../src/collaboration-plan.ts";
import {
  type CollaborationSessionService,
  createCollaborationSessionService,
} from "../../src/collaboration-sessions.ts";

/**
 * The CP3 exit gate's missing words: **two clients**.
 *
 * Every other clause of the gate already had a test — create and join a
 * session, edit a plan with conflict detection, replay from a cursor. What no
 * test could say before D6 was "two clients", because two service instances in
 * one process share a Map and agree by accident. Two CLIENT objects here share
 * nothing but a database: separate pools, separate adapter sets, separate
 * service instances, no in-process state between them. That is what two
 * processes against one database look like, minus the process boundary the
 * database does not care about.
 *
 * The test walks the gate in order:
 *
 *   A creates a session            B reads it and joins
 *   A plans a step                 B sees the step
 *   A updates it (version 1 → 2)   B's update against version 1 is refused
 *                                  with the row that won, not overwritten
 *   B appends an event             A replays it from its own cursor
 *   A disconnects (pool ended)     A reconnects and rebuilds canonical state
 *
 * The last step is the one that decides whether any of the rest is real: before
 * D6 the session, the plan and the log lived in a Map, and a reconnect would
 * have found an empty workspace.
 *
 * What this file does NOT claim: nothing drains the outbox. The queue row is
 * written and stays `pending`, which is D5's correction — a stream keeps its own
 * cursor and cannot honestly mark an event delivered for a fan-out it did not
 * perform.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = !DATABASE_URL && "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../../packages/db/migrations");

const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";

let adminPool: Pool | undefined;
let schema: string | undefined;
const openPools: Pool[] = [];

const admin = (): Pool => {
  if (DATABASE_URL === undefined) {
    throw new Error("DATABASE_URL is not set");
  }
  return new Pool({ connectionString: DATABASE_URL });
};

/** A pool in this run's schema, tracked so `after` can close every one of them. */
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
  schema = `api_two_clients_${randomUUID().replaceAll("-", "")}`;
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
  // One of these pools was ended by the restart test on purpose — that is the
  // point of it — and `pg` refuses a second `end`. Swallowing that is the
  // teardown being idempotent, not a test hiding a failure: the assertion that
  // mattered already ran against a pool that was genuinely closed.
  await Promise.all(openPools.map((entry) => entry.end().catch(() => undefined)));
  openPools.length = 0;
  if (schema !== undefined && DATABASE_URL !== undefined) {
    const teardown = admin();
    await teardown.query(`drop schema if exists ${schema} cascade`);
    await teardown.end();
  }
  schema = undefined;
});

/** One client: its own pool, its own ports, its own services. No shared state. */
type Client = {
  readonly ports: ReturnType<typeof createPostgresPorts>;
  readonly sessions: CollaborationSessionService;
  readonly plan: CollaborationPlanService;
  readonly pool: Pool;
};

const connect = (): Client => {
  const database = pool();
  const ports = createPostgresPorts({ pool: database });
  const now = (): Date => new Date();
  const audit = createAuditRecorder({ port: ports.audit, now });
  return {
    ports,
    pool: database,
    sessions: createCollaborationSessionService({
      sessions: ports.sessions,
      lanes: ports.lanes,
      memberships: ports.memberships,
      audit,
      now,
    }),
    plan: createCollaborationPlanService({
      plan: ports.plan,
      sessions: ports.sessions,
      memberships: ports.memberships,
      now,
    }),
  };
};

const seed = async (options: {
  readonly workspaceId: WorkspaceId;
  readonly owner: UserId;
  readonly members: readonly { readonly userId: UserId; readonly role: WorkspaceRole }[];
}): Promise<void> => {
  const setup = pool();
  for (const { userId } of [{ userId: options.owner }, ...options.members]) {
    await setup.query("insert into users (id, email, display_name) values ($1, $2, $3)", [
      userId,
      `${userId}@example.test`,
      "Test User",
    ]);
  }
  await setup.query("insert into workspaces (id, name, owner_user_id) values ($1, $2, $3)", [
    options.workspaceId,
    "Two Client Workspace",
    options.owner,
  ]);
  await inWorkspace(setup, options.workspaceId, async (client) => {
    await client.query(
      `insert into memberships (id, workspace_id, user_id, role) values ($1, $2, $3, $4)`,
      [randomUUID(), options.workspaceId, options.owner, "owner"],
    );
    for (const member of options.members) {
      await client.query(
        `insert into memberships (id, workspace_id, user_id, role) values ($1, $2, $3, $4)`,
        [randomUUID(), options.workspaceId, member.userId, member.role],
      );
    }
  });
};

test("two clients create, join, conflict, replay and rebuild from one database", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const editor = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ workspaceId, owner, members: [{ userId: editor, role: "editor" }] });

  const alice = connect();
  const bob = connect();

  // --- A creates a session; B, with its own pool, reads it ------------------
  const sessionId = randomUUID() as SessionId;
  const created = await alice.sessions.createSession({
    actorUserId: owner,
    workspaceId,
    sessionId,
    goal: "coordinate one change across two clients",
    baseCommit: BASE_COMMIT,
  });
  assert.ok(created.ok, "the owner may create a session");
  if (!created.ok) return;
  assert.equal(created.value.participants.length, 1);

  const seenByBob = await bob.sessions.readSession({ actorUserId: editor, workspaceId, sessionId });
  assert.ok(seenByBob.ok, "a session is durable, so the second client can read it");
  if (!seenByBob.ok) return;
  assert.equal(seenByBob.value.session.goal, "coordinate one change across two clients");

  // --- B joins --------------------------------------------------------------
  const joined = await bob.sessions.addParticipant({
    actorUserId: editor,
    workspaceId,
    sessionId,
    targetUserId: editor,
  });
  assert.ok(joined.ok);
  if (!joined.ok) return;
  assert.equal(joined.value.participants.length, 2);

  // --- A plans a step; B sees it -------------------------------------------
  const stepId = randomUUID() as PlanStepId;
  const planned = await alice.plan.createStep({
    actorUserId: owner,
    workspaceId,
    sessionId,
    stepId,
    title: "write the adapter",
  });
  assert.ok(planned.ok);
  if (!planned.ok) return;
  assert.equal(planned.value.version, 1);

  const bobPlan = await bob.plan.readPlan({ actorUserId: editor, workspaceId, sessionId });
  assert.ok(bobPlan.ok);
  if (!bobPlan.ok) return;
  assert.equal(bobPlan.value.steps.length, 1);
  assert.equal(bobPlan.value.steps[0]?.version, 1);

  // --- A wins the version; B's stale write is refused, not applied ----------
  const winner = await alice.plan.updateStep({
    actorUserId: owner,
    workspaceId,
    sessionId,
    stepId,
    expectedVersion: 1,
    title: "write the adapter and its test",
  });
  assert.ok(winner.ok);
  if (!winner.ok) return;
  assert.equal(winner.value.version, 2);

  const loser = await bob.plan.updateStep({
    actorUserId: editor,
    workspaceId,
    sessionId,
    stepId,
    expectedVersion: 1,
    state: "in_progress",
  });
  assert.equal(loser.ok, false);
  if (loser.ok) return;
  assert.equal(loser.reason, "version_conflict");
  // The response carries the row that won, so the client can reconcile instead
  // of guessing — and the losing edit changed nothing.
  assert.equal(loser.current?.title, "write the adapter and its test");
  assert.equal(loser.current?.state, "pending");
  assert.equal(loser.current?.version, 2);

  // --- B appends an event; A replays it from its own cursor ----------------
  // Appended through the port rather than the activity service: the service
  // validates a coordination event against the contract's discriminated union,
  // and this test is about durability and cursors rather than about the event
  // vocabulary, which `collaboration-activity.test.ts` already covers.
  const appended = await bob.ports.activity.append({
    outboxId: randomUUID(),
    eventId: randomUUID(),
    workspaceId,
    sessionId,
    actorId: editor,
    type: "plan.step.updated",
    schemaVersion: 1,
    sessionSequence: 1,
    payload: { stepId, version: 2 },
    occurredAt: new Date().toISOString(),
  });
  assert.equal(appended.status, "appended");
  if (appended.status !== "appended") return;

  const replayed = await alice.ports.activity.eventsAfter(workspaceId, 0, 100);
  assert.equal(replayed.length, 1, "the other client's cursor sees the event");
  assert.equal(replayed[0]?.eventId, appended.event.eventId);
  assert.equal(replayed[0]?.workspaceSequence, 1);
  assert.equal(await alice.ports.activity.latestSequence(workspaceId), 1);

  // The queue row exists and is untouched: nothing in this wave drains it.
  const outbox = await alice.ports.activity.listOutbox(workspaceId, { status: "pending" });
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0]?.eventId, appended.event.eventId);

  // --- A disconnects and reconnects ----------------------------------------
  // Ending the pool is the closest thing to a restart a test can do: no socket,
  // no prepared state, no in-process anything survives it.
  await alice.pool.end();
  const reconnected = connect();

  const rebuilt = await reconnected.sessions.readSession({
    actorUserId: owner,
    workspaceId,
    sessionId,
  });
  assert.ok(rebuilt.ok, "the session survived the restart");
  if (!rebuilt.ok) return;
  assert.equal(rebuilt.value.participants.length, 2, "and so did its participants");

  const rebuiltPlan = await reconnected.plan.readPlan({
    actorUserId: owner,
    workspaceId,
    sessionId,
  });
  assert.ok(rebuiltPlan.ok);
  if (!rebuiltPlan.ok) return;
  assert.equal(rebuiltPlan.value.steps.length, 1);
  assert.equal(rebuiltPlan.value.steps[0]?.version, 2);
  assert.equal(rebuiltPlan.value.steps[0]?.title, "write the adapter and its test");

  // Canonical state through replay: a client that was never connected reads the
  // whole log from zero and lands exactly where the two live clients are.
  const page = await reconnected.ports.activity.eventsAfter(workspaceId, 0, 100);
  assert.equal(page.length, 1);
  assert.deepEqual(page[0]?.payload, { stepId, version: 2 });
  assert.equal(await reconnected.ports.activity.latestSequence(workspaceId), 1);
  assert.equal(await reconnected.ports.activity.latestSessionSequence(workspaceId, sessionId), 1);
});

test("ending the session is visible to both clients and refuses further plan work", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ workspaceId, owner, members: [] });

  const alice = connect();
  const bob = connect();
  const sessionId = randomUUID() as SessionId;
  assert.ok(
    (
      await alice.sessions.createSession({
        actorUserId: owner,
        workspaceId,
        sessionId,
        goal: "end it from the other side",
        baseCommit: BASE_COMMIT,
      })
    ).ok,
  );

  const ended = await bob.sessions.endSession({ actorUserId: owner, workspaceId, sessionId });
  assert.ok(ended.ok);
  if (!ended.ok) return;
  assert.equal(ended.value.session.state, "closed");

  const fromAlice = await alice.sessions.readSession({
    actorUserId: owner,
    workspaceId,
    sessionId,
  });
  assert.ok(fromAlice.ok);
  if (!fromAlice.ok) return;
  assert.equal(fromAlice.value.session.state, "closed");
  assert.ok(fromAlice.value.session.closedAt !== undefined);

  // A closed session refuses new plan work through either client, because both
  // read the same row rather than their own copy of it.
  const refused = await alice.plan.createStep({
    actorUserId: owner,
    workspaceId,
    sessionId,
    stepId: randomUUID() as PlanStepId,
    title: "too late",
  });
  assert.equal(refused.ok, false);
  if (refused.ok) return;
  assert.equal(refused.reason, "session_closed");
});

test("a removed member's next request is refused by both clients", {
  skip: SKIP_REASON,
}, async () => {
  // The live-membership rule, across two clients: the role comes from the row,
  // not from anything either client holds, so a removal lands immediately.
  const owner = randomUUID() as UserId;
  const editor = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ workspaceId, owner, members: [{ userId: editor, role: "editor" }] });

  const alice = connect();
  const bob = connect();
  const sessionId = randomUUID() as SessionId;
  assert.ok(
    (
      await alice.sessions.createSession({
        actorUserId: owner,
        workspaceId,
        sessionId,
        goal: "revocation lands on the next request",
        baseCommit: BASE_COMMIT,
      })
    ).ok,
  );

  const before = await bob.sessions.listSessions({ actorUserId: editor, workspaceId });
  assert.ok(before.ok, "an editor may read the session list");

  await alice.ports.membershipWrites.removeMembership(
    editor,
    workspaceId,
    new Date().toISOString(),
  );

  const after = await bob.sessions.listSessions({ actorUserId: editor, workspaceId });
  assert.equal(after.ok, false);
  if (after.ok) return;
  assert.equal(after.reason, "forbidden");
});
