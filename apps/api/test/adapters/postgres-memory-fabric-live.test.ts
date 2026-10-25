import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { after, before, test } from "node:test";
import type { EventId, MemoryId, UserId, WorkspaceId } from "@codehaven/contracts";
import { createMemoryProjection } from "@codehaven/memory-core";
import { Pool } from "pg";
import { applyMigrations } from "../../../../packages/db/src/index.ts";
import { createPostgresPorts, type PostgresPorts } from "../../src/adapters/postgres.ts";
import type { MemoryEventDraft, MemoryPort } from "../../src/ports.ts";

/**
 * The memory store against a real Postgres.
 *
 * WHAT THIS FILE IS FOR
 *
 * The fabric's projection has been proven as pure domain for a while: apply
 * events, derive items, claims, a graph. What had never been proven is that the
 * projection survives a database — that a sequence the store assigned is one the
 * projection accepts, that a materialised item can be read back as the thing the
 * projection produced, and that a refused event leaves nothing behind.
 *
 * The load-bearing assertion is `the cache equals a fresh replay`. It is the
 * whole justification for materialising at all: if the stored items and a replay
 * of the stored log ever disagree, the cache is a second source of truth and the
 * design has failed quietly.
 *
 * WHAT IT DOES NOT CLAIM
 *
 * It does not prove the routes. Nothing serves memory over HTTP yet — that is
 * wave E4 — so this file drives the port directly.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = "DATABASE_URL is not set; no Postgres is available here";
const MIGRATIONS_DIR = path.join(import.meta.dirname, "../../../../packages/db/migrations");

const HASH = "a".repeat(64);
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
const memory = (): MemoryPort => ports().memory;

before(async () => {
  if (DATABASE_URL === undefined) {
    return;
  }
  schema = `api_memory_${randomUUID().replaceAll("-", "")}`;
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

/** A user and a workspace they own. No membership needed: the policy reads the context. */
const seedWorkspace = async (): Promise<{ workspaceId: WorkspaceId; userId: UserId }> => {
  const userId = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await db().query("insert into users (id, email, display_name) values ($1, $2, $3)", [
    userId,
    `${userId}@example.test`,
    "Memory User",
  ]);
  await db().query("insert into workspaces (id, name, owner_user_id) values ($1, $2, $3)", [
    workspaceId,
    "Memory Workspace",
    userId,
  ]);
  return { workspaceId, userId };
};

const actorOf = (userId: UserId) => ({
  actorId: userId,
  kind: "user" as const,
  ownerUserId: userId,
});

const sourceRef = () => ({
  kind: "user_confirmed" as const,
  refId: "ref-1",
  capturedAt: OCCURRED_AT,
});

const fileAnchor = () => ({
  kind: "file" as const,
  path: "src/session/mission-control.ts",
  contentHash: HASH,
});

/** A proposal, as a client would send it. */
const proposed = (options: {
  workspaceId: WorkspaceId;
  userId: UserId;
  memoryId: MemoryId;
  statement: string;
  scope?: "workspace_shared" | "session_shared" | "portable_user";
  eventId?: EventId;
}): MemoryEventDraft => ({
  eventId: options.eventId ?? (randomUUID() as EventId),
  workspaceId: options.workspaceId,
  actorId: options.userId,
  idempotencyKey: `idem-${randomUUID()}`,
  occurredAt: OCCURRED_AT,
  schemaVersion: 1,
  type: "memory.proposed",
  payload: {
    memoryId: options.memoryId,
    scope: options.scope ?? "workspace_shared",
    status: "proposed",
    kind: "fact",
    statement: options.statement,
    claims: [],
    anchors: [fileAnchor()],
    sourceRefs: [sourceRef()],
    confidence: 0.7,
    revision: 1,
    actor: actorOf(options.userId),
    reasonCode: "agent_proposal",
  },
});

/** The approval of a proposal, which is the event that settles it. */
const approved = (options: {
  workspaceId: WorkspaceId;
  userId: UserId;
  memoryId: MemoryId;
  statement: string;
}): MemoryEventDraft => ({
  eventId: randomUUID() as EventId,
  workspaceId: options.workspaceId,
  actorId: options.userId,
  idempotencyKey: `idem-${randomUUID()}`,
  occurredAt: OCCURRED_AT,
  schemaVersion: 1,
  type: "memory.approved",
  payload: {
    memoryId: options.memoryId,
    scope: "workspace_shared",
    status: "approved",
    kind: "fact",
    statement: options.statement,
    claims: [],
    anchors: [fileAnchor()],
    sourceRefs: [sourceRef()],
    confidence: 0.9,
    revision: 2,
    actor: actorOf(options.userId),
    reasonCode: "user_confirmed",
  },
});

test("an append assigns the sequence and materialises the item", async (t) => {
  if (DATABASE_URL === undefined) {
    t.skip(SKIP_REASON);
    return;
  }
  const { workspaceId, userId } = await seedWorkspace();
  const memoryId = randomUUID() as MemoryId;

  const first = await memory().append(
    proposed({ workspaceId, userId, memoryId, statement: "The API validates every body with zod" }),
  );
  assert.equal(first.status, "appended");
  assert.equal(first.status === "appended" ? first.sequence : 0, 1);

  const items = await memory().items(workspaceId);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.id, memoryId);
  assert.equal(items[0]?.status, "proposed");
  assert.equal(items[0]?.statement, "The API validates every body with zod");
  assert.equal(items[0]?.anchors.length, 1);
  assert.equal(items[0]?.anchors[0]?.kind, "file");
  assert.equal(items[0]?.workspaceId, workspaceId);
});

test("the cache equals a fresh replay of the log", async (t) => {
  if (DATABASE_URL === undefined) {
    t.skip(SKIP_REASON);
    return;
  }
  const { workspaceId, userId } = await seedWorkspace();
  const first = randomUUID() as MemoryId;
  const second = randomUUID() as MemoryId;

  await memory().append(
    proposed({ workspaceId, userId, memoryId: first, statement: "One shared fact" }),
  );
  await memory().append(
    approved({ workspaceId, userId, memoryId: first, statement: "One shared fact" }),
  );
  await memory().append(
    proposed({ workspaceId, userId, memoryId: second, statement: "Another shared fact" }),
  );

  const events = await memory().events(workspaceId);
  assert.deepEqual(
    events.map((event) => event.sequence),
    [1, 2, 3],
    "the store assigns a gapless sequence per workspace",
  );

  const replay = createMemoryProjection({ workspaceId }).rebuild(events);
  const items = await memory().items(workspaceId);

  // The claim this file exists to make. A cache that disagrees with the log is a
  // second source of truth, and the disagreement would be invisible until
  // somebody trusted the wrong one.
  assert.deepEqual(items, replay.items);
  assert.equal(items.find((item) => item.id === first)?.status, "approved");
  assert.equal(items.find((item) => item.id === second)?.status, "proposed");
});

test("a retry is a duplicate, and a reused id with new content is refused", async (t) => {
  if (DATABASE_URL === undefined) {
    t.skip(SKIP_REASON);
    return;
  }
  const { workspaceId, userId } = await seedWorkspace();
  const memoryId = randomUUID() as MemoryId;
  const draft = proposed({ workspaceId, userId, memoryId, statement: "Retried on purpose" });

  assert.equal((await memory().append(draft)).status, "appended");

  // The same event again: a producer that timed out and retried must not have to
  // guess whether its first attempt landed.
  const retry = await memory().append(draft);
  assert.equal(retry.status, "duplicate");
  assert.equal(retry.status === "duplicate" ? retry.sequence : 0, 1);

  // Same id, different content: the id is not a licence to overwrite history.
  const reused = await memory().append({
    ...draft,
    payload: { ...draft.payload, statement: "Different words, same id" },
  } as unknown as MemoryEventDraft);
  assert.equal(reused.status, "rejected");
  assert.equal(reused.status === "rejected" ? reused.code : "", "event_id_reuse");

  const events = await memory().events(workspaceId);
  assert.equal(events.length, 1, "a refused append leaves no row");
});

test("a private scope is refused before it can reach the shared log", async (t) => {
  if (DATABASE_URL === undefined) {
    t.skip(SKIP_REASON);
    return;
  }
  const { workspaceId, userId } = await seedWorkspace();

  // `portable_user` is the one worth naming: it follows its user between
  // workspaces, and the authorization layer already treats it as owned. A
  // workspace log that accepted it would publish it to every member.
  const result = await memory().append(
    proposed({
      workspaceId,
      userId,
      memoryId: randomUUID() as MemoryId,
      statement: "A private note",
      scope: "portable_user",
    }),
  );

  assert.equal(result.status, "rejected");
  // The contract refuses it first, so the store reports `invalid_event`; the
  // projection would refuse it too, and the point of the test is that neither
  // refusal leaves anything behind.
  assert.equal(result.status === "rejected" ? result.code : "", "invalid_event");
  assert.match(result.status === "rejected" ? result.message : "", /private scope/);
  assert.deepEqual(await memory().events(workspaceId), []);
  assert.deepEqual(await memory().items(workspaceId), []);
});

test("one workspace cannot read another's memory", async (t) => {
  if (DATABASE_URL === undefined) {
    t.skip(SKIP_REASON);
    return;
  }
  const left = await seedWorkspace();
  const right = await seedWorkspace();

  await memory().append(
    proposed({
      workspaceId: left.workspaceId,
      userId: left.userId,
      memoryId: randomUUID() as MemoryId,
      statement: "Left workspace only",
    }),
  );

  // The tenant policy, not a filter in the adapter: the second read runs under
  // the other workspace's context and the row is simply not there.
  assert.equal((await memory().items(left.workspaceId)).length, 1);
  assert.deepEqual(await memory().items(right.workspaceId), []);
  assert.deepEqual(await memory().events(right.workspaceId), []);
});
