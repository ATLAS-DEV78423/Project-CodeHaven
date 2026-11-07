import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { after, before, test } from "node:test";
import type {
  EventId,
  NotificationId,
  UserId,
  WorkspaceId,
  WorkspaceRole,
} from "@codehaven/contracts";
import { Pool, type PoolClient } from "pg";
import { applyMigrations } from "../../../../packages/db/src/index.ts";
import { createPostgresActivityPort } from "../../src/adapters/postgres-activity.ts";
import { createPostgresNotificationPort } from "../../src/adapters/postgres-notifications.ts";
import type { NotificationPort } from "../../src/ports.ts";

/**
 * `NotificationPort` against a real Postgres, including 0018's three policies.
 *
 * WHAT THIS FILE IS FOR
 *
 * The unique `(recipient_id, event_id)` is the whole reason the table exists:
 * a consumer that crashes between the write and the queue's `delivered` mark
 * runs the same append again, and the constraint is what makes that a no-op
 * instead of a second notification for one proposal. So the assertion is
 * "written" then "duplicate", and then the row count — a returning-row check
 * alone would pass against an adapter that inserted twice and filtered one out.
 *
 * WHAT IT ALSO PROVES, BECAUSE IT IS THE SAME STATEMENT
 *
 * The select policy reads `codehaven.user_id`, not the tenant. A read issued
 * under the tenant context returns nothing for everybody, and every negative
 * assertion in this file would still pass — only the positive one, the owner
 * seeing their own row, goes red. Both directions are asserted here so the
 * silent-empty failure cannot hide: the recipient sees exactly one row and
 * another member of the same workspace sees none.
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

/** Run statements with one context setting, the way the adapter does. */
const withSetting = async <T>(
  setting: "codehaven.workspace_id" | "codehaven.user_id",
  value: string,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> => {
  const client = await db().connect();
  try {
    await client.query("begin");
    await client.query(`select set_config('${setting}', $1, true)`, [value]);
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

const inWorkspace = <T>(workspaceId: WorkspaceId, run: (client: PoolClient) => Promise<T>) =>
  withSetting("codehaven.workspace_id", workspaceId, run);

const asUser = <T>(userId: UserId, run: (client: PoolClient) => Promise<T>) =>
  withSetting("codehaven.user_id", userId, run);

before(async () => {
  if (DATABASE_URL === undefined) {
    return;
  }
  schema = `api_notifications_${randomUUID().replaceAll("-", "")}`;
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

const notifications = (): NotificationPort => createPostgresNotificationPort(db());

/** A user. Separate from the membership so one person can own two workspaces. */
const seedUser = async (userId: UserId): Promise<void> => {
  await db().query("insert into users (id, email, display_name) values ($1, $2, $3)", [
    userId,
    `${userId}@example.test`,
    "Notification Test",
  ]);
};

/** A workspace. Separate from the membership so one workspace can hold two people. */
const seedWorkspace = async (workspaceId: WorkspaceId, ownerUserId: UserId): Promise<void> => {
  await db().query("insert into workspaces (id, name, owner_user_id) values ($1, $2, $3)", [
    workspaceId,
    "Notification Workspace",
    ownerUserId,
  ]);
};

/** One membership in an existing workspace. */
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

/**
 * One durable event, through the real log port.
 *
 * `notifications.event_id` is a foreign key to `activity_events`, so the row
 * cannot be written against a made-up id — and writing it through `append` is
 * also what puts the matching queue row there, which is the shape the drain
 * produces in production.
 */
const seedEvent = async (options: {
  readonly workspaceId: WorkspaceId;
  readonly actorId: UserId;
}): Promise<EventId> => {
  const appended = await createPostgresActivityPort({ pool: db(), now: () => new Date() }).append({
    outboxId: randomUUID(),
    eventId: randomUUID(),
    workspaceId: options.workspaceId,
    actorId: options.actorId,
    type: "memory.proposed",
    schemaVersion: 1,
    payload: {
      memoryId: randomUUID(),
      scope: "workspace_shared",
      status: "proposed",
      kind: "fact",
      statement: "the deploy step needs a clean tree",
      claims: [],
      anchors: [],
      sourceRefs: [],
      confidence: 0.9,
      revision: 1,
      actor: { actorId: options.actorId, kind: "user", ownerUserId: options.actorId },
      reasonCode: "observed",
    },
    occurredAt: new Date().toISOString(),
  });
  if (appended.status !== "appended") {
    throw new Error(`the activity append was refused: ${appended.status}`);
  }
  return appended.event.eventId as EventId;
};

const appendNotification = (options: {
  readonly workspaceId: WorkspaceId;
  readonly recipientId: UserId;
  readonly eventId: EventId;
  readonly notificationId?: NotificationId;
}) =>
  notifications().append({
    notificationId: options.notificationId ?? (randomUUID() as NotificationId),
    workspaceId: options.workspaceId,
    recipientId: options.recipientId,
    kind: "memory.review",
    eventId: options.eventId,
    subjectId: "88888888-8888-4888-8888-888888888888",
    createdAt: new Date().toISOString(),
  });

/** The recipient's own view of the table, which is what the policy admits. */
const countVisible = async (userId: UserId): Promise<number> => {
  const result = await asUser(userId, (client) =>
    client.query<{ count: number }>("select count(*)::int as count from notifications"),
  );
  return result.rows[0]?.count ?? -1;
};

test("the same (recipient, event) twice is written then duplicate, and one row exists", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const editor = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seedUser(owner);
  await seedUser(editor);
  await seedWorkspace(workspaceId, owner);
  await seedMembership({ workspaceId, userId: owner, role: "owner" });
  await seedMembership({ workspaceId, userId: editor, role: "editor" });
  const eventId = await seedEvent({ workspaceId, actorId: owner });

  // A different id each time: the retry the constraint has to absorb is a new
  // attempt at the same event, not a replay of the same row.
  assert.equal(await appendNotification({ workspaceId, recipientId: owner, eventId }), "written");
  assert.equal(await appendNotification({ workspaceId, recipientId: owner, eventId }), "duplicate");

  // One row, and the recipient is the only one who can see it. A count under
  // the wrong context would be zero for everybody, so both directions matter.
  assert.equal(await countVisible(owner), 1, "a duplicate append must not write a second row");
  assert.equal(await countVisible(editor), 0, "the read policy is the recipient, not the tenant");

  const listed = await notifications().listForRecipient(workspaceId, owner, 10);
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.kind, "memory.review");
  assert.equal(listed[0]?.eventId, eventId);
  assert.equal(listed[0]?.readAt, undefined);

  // The same row is invisible to another member of the same workspace, through
  // both reads the port offers.
  assert.deepEqual(await notifications().listForRecipient(workspaceId, editor, 10), []);
  assert.equal(
    await notifications().findForRecipient(
      workspaceId,
      editor,
      listed[0]?.notificationId as NotificationId,
    ),
    undefined,
  );
});

test("a read keeps the first timestamp, and only its recipient can set it", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const editor = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  const otherWorkspace = randomUUID() as WorkspaceId;
  await seedUser(owner);
  await seedUser(editor);
  await seedWorkspace(workspaceId, owner);
  await seedWorkspace(otherWorkspace, owner);
  await seedMembership({ workspaceId, userId: owner, role: "owner" });
  await seedMembership({ workspaceId, userId: editor, role: "editor" });
  await seedMembership({ workspaceId: otherWorkspace, userId: owner, role: "owner" });
  const eventId = await seedEvent({ workspaceId, actorId: owner });
  await appendNotification({ workspaceId, recipientId: owner, eventId });

  const [row] = await notifications().listForRecipient(workspaceId, owner, 10);
  assert.ok(row);
  const first = "2026-10-31T00:00:00.000Z";
  const second = "2026-10-31T00:05:00.000Z";

  assert.equal(await notifications().markRead(workspaceId, owner, row.notificationId, first), true);
  // `set read_at = coalesce(read_at, $4)`: a refresh does not re-date the read.
  assert.equal(
    await notifications().markRead(workspaceId, owner, row.notificationId, second),
    true,
  );
  const stored = await notifications().findForRecipient(workspaceId, owner, row.notificationId);
  assert.equal(stored?.readAt, first);

  // Another member cannot acknowledge it: the row is not theirs, so the update
  // matches nothing and reports `false` rather than a silent success.
  assert.equal(
    await notifications().markRead(workspaceId, editor, row.notificationId, second),
    false,
  );
  // Nor can the recipient acknowledge it from a workspace it does not live in.
  assert.equal(
    await notifications().markRead(otherWorkspace, owner, row.notificationId, second),
    false,
  );
  assert.equal(
    (await notifications().findForRecipient(workspaceId, owner, row.notificationId))?.readAt,
    first,
  );
});
