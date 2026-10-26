import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { after, before, test } from "node:test";
import {
  agentCapabilitiesSchema,
  type CommentId,
  type LaneId,
  type PlanStepId,
  providerIdSchema,
  type SessionId,
  type UserId,
  type WorkspaceId,
  type WorkspaceRole,
} from "@codehaven/contracts";
import { Pool, type PoolClient } from "pg";
import { applyMigrations } from "../../../../packages/db/src/index.ts";
import { createPostgresPorts, type PostgresPorts } from "../../src/adapters/postgres.ts";
import type {
  StoredComment,
  StoredInvitation,
  StoredSession,
  StoredSessionParticipant,
  StoredStepDependency,
} from "../../src/ports.ts";

/**
 * The whole port surface against a real Postgres, including the row-level
 * security it has to work under.
 *
 * Every test here skips unless `DATABASE_URL` is set, and CI supplies
 * `postgres:16` with a non-superuser role. The suite has been run against
 * PostgreSQL 16 with a `nosuperuser`, `nobypassrls` role, which matters: a
 * superuser would satisfy every policy and the RLS assertions would prove
 * nothing while passing.
 *
 * Two things it deliberately does differently from `postgres.test.ts`:
 *
 * 1. Every fixture write that lands in a policed table goes through the
 *    workspace context. Without it the insert is refused with 42501 for a
 *    non-superuser role — and worse, it silently succeeds for a superuser,
 *    which would make this file pass while proving nothing.
 * 2. It asserts the pre-membership paths specifically — preview and accept by
 *    token hash, and the workspace list across workspaces — because those are
 *    the ones migration 0007 exists for.
 *
 * The control-plane half (§D6) is the part that decides whether CP3 is real:
 * sessions, lanes, plan steps and the activity log are written by these ports
 * and by nothing else, so a restart, a second process and a second client all
 * depend on the statements here being right.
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

const ports = (): PostgresPorts => createPostgresPorts({ pool: db() });

const hashToken = (token: string): string =>
  createHash("sha256").update(token, "utf8").digest("hex");

const mintToken = (): string => randomBytes(32).toString("base64url");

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
  // A uniquely named schema per run: the whole file works inside it and drops
  // it afterwards, so nothing outlives the test.
  schema = `api_ports_${randomUUID().replaceAll("-", "")}`;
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

/** A user and a workspace, with the caller as a member of the role given. */
const seed = async (options: {
  readonly userId: UserId;
  readonly workspaceId: WorkspaceId;
  readonly role: WorkspaceRole;
  readonly removedAt?: string;
}): Promise<void> => {
  await db().query("insert into users (id, email, display_name) values ($1, $2, $3)", [
    options.userId,
    `${options.userId}@example.test`,
    "Test User",
  ]);
  await db().query("insert into workspaces (id, name, owner_user_id) values ($1, $2, $3)", [
    options.workspaceId,
    "Test Workspace",
    options.userId,
  ]);
  await inWorkspace(options.workspaceId, (client) =>
    client.query(
      `insert into memberships (id, workspace_id, user_id, role, removed_at)
       values ($1, $2, $3, $4, $5)`,
      [randomUUID(), options.workspaceId, options.userId, options.role, options.removedAt ?? null],
    ),
  );
};

const invitationFor = (options: {
  readonly workspaceId: WorkspaceId;
  readonly createdBy: UserId;
  readonly token: string;
  readonly maxUses?: number;
  readonly expiresAt?: string;
}): StoredInvitation => ({
  invitationId: randomUUID() as StoredInvitation["invitationId"],
  workspaceId: options.workspaceId,
  createdBy: options.createdBy,
  role: "editor",
  tokenHash: hashToken(options.token),
  expiresAt: options.expiresAt ?? new Date(Date.now() + 86_400_000).toISOString(),
  maxUses: options.maxUses ?? 1,
  useCount: 0,
});

// ---------------------------------------------------------------------------
// The context setting itself
// ---------------------------------------------------------------------------

test("a connection that carried a context setting denies rows instead of raising", {
  skip: SKIP_REASON,
}, async () => {
  // The fail-closed property migration 0005 documents — "no setting, no rows" —
  // holds only for a connection that has never carried one. `set_config(...,
  // true)` is transaction-local, but the PLACEHOLDER it defines is not: at
  // commit Postgres resets a custom GUC to the empty string, not to NULL. From
  // then on `current_setting(name, true)` returns '' rather than NULL, and a
  // bare `::uuid` cast raises 22P02 — so the policy errors instead of matching
  // zero rows.
  //
  // Every pooled connection reaches that state after its first workspace-scoped
  // transaction, which is why this is a regression test rather than a note: the
  // predicate has to be `nullif(current_setting(name, true), '')::uuid`.
  const userId = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId, workspaceId, role: "owner" });
  await inWorkspace(workspaceId, (client) =>
    client.query(
      `insert into repository_links (id, workspace_id, remote_url, default_branch) values ($1, $2, $3, $4)`,
      [randomUUID(), workspaceId, "https://example.test/context.git", "main"],
    ),
  );

  const client = await db().connect();
  try {
    await client.query("begin");
    await client.query("select set_config('codehaven.workspace_id', $1, true)", [workspaceId]);
    await client.query("commit");

    // `repository_links` carries exactly one policy and no self-read exemption,
    // so this count can only be answered by the tenant predicate.
    const result = await client.query<{ count: number }>(
      "select count(*)::int as count from repository_links",
    );
    assert.equal(result.rows[0]?.count, 0, "a connection with no context must see no rows");
  } finally {
    client.release();
  }
});

// ---------------------------------------------------------------------------
// Workspaces and memberships
// ---------------------------------------------------------------------------

test("a workspace round-trips and lists for its member only", { skip: SKIP_REASON }, async () => {
  const owner = randomUUID() as UserId;
  const stranger = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });
  await db().query("insert into users (id, email, display_name) values ($1, $2, $3)", [
    stranger,
    `${stranger}@example.test`,
    "Stranger",
  ]);

  const { workspaces } = ports();
  await workspaces.createWorkspace({
    workspaceId: randomUUID() as WorkspaceId,
    name: "Other",
    ownerUserId: owner,
  });

  const found = await workspaces.findWorkspace(workspaceId);
  assert.equal(found?.name, "Test Workspace");
  assert.equal(found?.ownerUserId, owner);

  // The list spans workspaces, so it runs under `codehaven.user_id` rather
  // than a tenant context — this is the query migration 0007 exists for.
  const listed = await workspaces.listWorkspacesForUser(owner);
  assert.ok(listed.some((summary) => summary.workspaceId === workspaceId));
  assert.deepEqual(await workspaces.listWorkspacesForUser(stranger), []);
});

test("a removed membership leaves the workspace list", { skip: SKIP_REASON }, async () => {
  const userId = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId, workspaceId, role: "editor" });

  await ports().membershipWrites.removeMembership(userId, workspaceId, new Date().toISOString());

  assert.deepEqual(await ports().workspaces.listWorkspacesForUser(userId), []);
  const membership = await ports().memberships.findMembership(userId, workspaceId);
  assert.ok(membership?.removedAt !== undefined);
});

test("re-adding a removed member reactivates the one row", { skip: SKIP_REASON }, async () => {
  const userId = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId, workspaceId, role: "viewer" });

  const { membershipWrites, memberships } = ports();
  await membershipWrites.removeMembership(userId, workspaceId, new Date().toISOString());
  await membershipWrites.addMembership({ userId, workspaceId, role: "editor" });

  const membership = await memberships.findMembership(userId, workspaceId);
  assert.equal(membership?.role, "editor");
  assert.equal(membership?.removedAt, undefined);

  // Counting the rows is itself a read of a policed table, so it needs the
  // tenant context like every other statement that touches one — without it the
  // policy returns zero rows and the assertion would pass for the wrong reason.
  const rows = await inWorkspace(workspaceId, (client) =>
    client.query<{ count: string }>(
      "select count(*) from memberships where workspace_id = $1 and user_id = $2",
      [workspaceId, userId],
    ),
  );
  assert.equal(rows.rows[0]?.count, "1", "reactivation must not insert a second row");
});

// ---------------------------------------------------------------------------
// Invitations — the pre-membership paths
// ---------------------------------------------------------------------------

test("an invitation is previewable and acceptable by token hash alone", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const invitee = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });
  await db().query("insert into users (id, email, display_name) values ($1, $2, $3)", [
    invitee,
    `${invitee}@example.test`,
    "Invitee",
  ]);

  const token = mintToken();
  const stored = invitationFor({ workspaceId, createdBy: owner, token });
  const { invitations, membershipWrites, memberships, repositoryLinks } = ports();

  await invitations.saveInvitation(stored);
  await inWorkspace(workspaceId, (client) =>
    client.query(
      `insert into repository_links (id, workspace_id, remote_url, default_branch) values ($1, $2, $3, $4)`,
      [randomUUID(), workspaceId, "https://example.test/haven.git", "main"],
    ),
  );

  // Preview: the invitee is not a member, so the tenant policy cannot match.
  // 0007's token policy is what makes this read possible.
  const previewed = await invitations.findByTokenHash(stored.tokenHash);
  assert.equal(previewed?.workspaceId, workspaceId);
  assert.equal(previewed?.useCount, 0);

  const link = await repositoryLinks.findRepositoryLink(workspaceId);
  assert.equal(link?.remoteUrl, "https://example.test/haven.git");

  // Accept: one guarded update, no workspace context available yet.
  const consumed = await invitations.acceptInvitation(stored.tokenHash, new Date().toISOString());
  assert.ok(consumed !== undefined);
  assert.equal(consumed.useCount, 1);
  assert.ok(consumed.acceptedAt !== undefined);

  await membershipWrites.addMembership({
    userId: invitee,
    workspaceId: consumed.workspaceId,
    role: consumed.role,
  });
  assert.equal((await memberships.findMembership(invitee, workspaceId))?.role, "editor");

  // The invite is single use: a second accept of the same token finds no row.
  assert.equal(
    await invitations.acceptInvitation(stored.tokenHash, new Date().toISOString()),
    undefined,
  );
});

test("a revoked invitation cannot be accepted and disappears from the preview", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });

  const token = mintToken();
  const stored = invitationFor({ workspaceId, createdBy: owner, token });
  const { invitations } = ports();
  await invitations.saveInvitation(stored);

  // The workspace id is what makes this update match a row at all. Without it
  // the statement would affect nothing and still report success — the reason
  // `revokeInvitation` carries the workspace rather than the id alone.
  await invitations.revokeInvitation(workspaceId, stored.invitationId, new Date().toISOString());

  const listed = await invitations.listInvitations(workspaceId);
  assert.equal(listed.length, 1);
  assert.ok(listed[0]?.revokedAt !== undefined);
  assert.equal(
    await invitations.acceptInvitation(stored.tokenHash, new Date().toISOString()),
    undefined,
  );
});

test("an expired invitation is refused by the same statement that spends a use", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });

  const stored = invitationFor({
    workspaceId,
    createdBy: owner,
    token: mintToken(),
    expiresAt: new Date(Date.now() - 1000).toISOString(),
  });
  const { invitations } = ports();
  await invitations.saveInvitation(stored);

  assert.equal(
    await invitations.acceptInvitation(stored.tokenHash, new Date().toISOString()),
    undefined,
  );
  // Refused, not spent: `use_count` must still be zero.
  const listed = await invitations.listInvitations(workspaceId);
  assert.equal(listed[0]?.useCount, 0);
});

// ---------------------------------------------------------------------------
// Repository identity (CP2.5)
// ---------------------------------------------------------------------------

test("a confirmed identity round-trips and a second confirmation replaces it", {
  skip: SKIP_REASON,
}, async () => {
  // The delete-then-insert is the load-bearing part: `0002` allows several
  // links per workspace and the read takes the oldest, so an insert-only save
  // would leave the first identity being returned for ever — a write that
  // reports success and changes nothing observable.
  const userId = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId, workspaceId, role: "owner" });

  const { repositoryLinks } = ports();
  const at = new Date().toISOString();
  const head = "0123456789abcdef0123456789abcdef01234567";

  const saved = await repositoryLinks.saveRepositoryLink({
    workspaceId,
    remoteUrl: "github.com/codehaven/haven",
    defaultBranch: "main",
    confirmedBy: userId,
    confirmedAt: at,
    confirmedHead: head,
  });
  assert.equal(saved.remoteUrl, "github.com/codehaven/haven");
  assert.equal(saved.confirmedBy, userId);
  assert.equal(saved.confirmedHead, head);

  const found = await repositoryLinks.findRepositoryLink(workspaceId);
  assert.equal(found?.remoteUrl, "github.com/codehaven/haven");

  const replaced = await repositoryLinks.saveRepositoryLink({
    workspaceId,
    remoteUrl: "github.com/codehaven/other",
    defaultBranch: "trunk",
    confirmedBy: userId,
    confirmedAt: at,
    confirmedHead: null,
  });
  assert.equal(replaced.remoteUrl, "github.com/codehaven/other");
  assert.equal(replaced.confirmedHead, undefined);

  assert.equal(
    (await repositoryLinks.findRepositoryLink(workspaceId))?.remoteUrl,
    "github.com/codehaven/other",
  );

  // One row, not two: the read above would otherwise still see the first one.
  const rows = await inWorkspace(workspaceId, (client) =>
    client.query<{ count: string }>(
      "select count(*) from repository_links where workspace_id = $1",
      [workspaceId],
    ),
  );
  assert.equal(rows.rows[0]?.count, "1", "a replacement must not leave the old link behind");
});

test("a confirmation in one workspace is invisible from another", {
  skip: SKIP_REASON,
}, async () => {
  // The tenant policy covers the delete as well as the insert, so a mismatched
  // workspace context cannot remove another workspace's identity.
  const ownerOfFirst = randomUUID() as UserId;
  const ownerOfSecond = randomUUID() as UserId;
  const first = randomUUID() as WorkspaceId;
  const second = randomUUID() as WorkspaceId;
  await seed({ userId: ownerOfFirst, workspaceId: first, role: "owner" });
  await seed({ userId: ownerOfSecond, workspaceId: second, role: "owner" });

  const { repositoryLinks } = ports();
  const at = new Date().toISOString();
  await repositoryLinks.saveRepositoryLink({
    workspaceId: first,
    remoteUrl: "github.com/codehaven/haven",
    defaultBranch: "main",
    confirmedBy: ownerOfFirst,
    confirmedAt: at,
    confirmedHead: null,
  });

  assert.equal(await repositoryLinks.findRepositoryLink(second), undefined);
  assert.equal(
    (await repositoryLinks.findRepositoryLink(first))?.remoteUrl,
    "github.com/codehaven/haven",
  );
});

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

test("an audit event is written in its workspace and cannot be rewritten", {
  skip: SKIP_REASON,
}, async () => {
  const userId = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId, workspaceId, role: "owner" });

  const eventId = randomUUID();
  await ports().audit.recordAuditEvent({
    eventId,
    workspaceId,
    actorUserId: userId,
    action: "invite.create",
    targetType: "invitation",
    metadata: { role: "editor", maxUses: 1 },
    createdAt: new Date().toISOString(),
  });

  const read = await inWorkspace(workspaceId, (client) =>
    client.query<{ metadata: { role: string } }>(
      "select metadata from audit_events where id = $1",
      [eventId],
    ),
  );
  assert.equal(read.rows[0]?.metadata.role, "editor");

  // 0005 grants no UPDATE and no DELETE policy, so both affect zero rows.
  const tampered = await inWorkspace(workspaceId, (client) =>
    client.query("update audit_events set action = 'tampered' where id = $1", [eventId]),
  );
  assert.equal(tampered.rowCount, 0);
});

// ---------------------------------------------------------------------------
// Accounts, credentials, challenges
// ---------------------------------------------------------------------------

test("an account is created, found by its normalized address, and marked verified", {
  skip: SKIP_REASON,
}, async () => {
  const { accounts } = ports();
  const userId = randomUUID() as UserId;
  const at = new Date().toISOString();

  const created = await accounts.createAccount({
    userId,
    normalizedEmail: "person@example.test",
    at,
  });
  assert.equal(created.normalizedEmail, "person@example.test");
  assert.equal(created.displayName, undefined);
  assert.equal(created.emailVerifiedAt, undefined);

  // The port takes a NORMALIZED address, and `normalizeEmail` is the single
  // normalization point in the system: the service applies it before every call
  // and `createAccount` stores that form. The lookup is therefore an exact
  // equality on `lower(email)` against 0001's index, with no second
  // normalization here — a mixed-case argument is out of contract and finds
  // nothing rather than a different row.
  assert.equal((await accounts.findByNormalizedEmail("person@example.test"))?.userId, userId);
  assert.equal(await accounts.findByNormalizedEmail("PERSON@example.test"), undefined);

  // Case-insensitive uniqueness is enforced where it belongs: the unique index
  // on `lower(email)`. A second registration differing only by case is refused
  // by the store even if a caller skipped normalization, so "one address" holds
  // independently of the read path.
  await assert.rejects(
    accounts.createAccount({
      userId: randomUUID() as UserId,
      normalizedEmail: "PERSON@example.test",
      at,
    }),
    /duplicate key|unique constraint/i,
  );

  const verified = await accounts.markEmailVerified(userId, at);
  assert.equal(verified.emailVerifiedAt, at);
});

test("a credential upsert clears the throttle and a reset clears the lock", {
  skip: SKIP_REASON,
}, async () => {
  const { accounts, credentials } = ports();
  const userId = randomUUID() as UserId;
  const at = new Date().toISOString();
  await accounts.createAccount({ userId, normalizedEmail: `${userId}@example.test`, at });

  const saved = await credentials.saveCredential({ userId, passwordHash: "hash-one", at });
  assert.equal(saved.failedAttempts, 0);

  await credentials.recordFailedAttempt(userId, at);
  const bumped = await credentials.recordFailedAttempt(userId, at);
  assert.equal(bumped.failedAttempts, 2);

  const locked = await credentials.lockAccount(userId, new Date(Date.now() + 60_000).toISOString());
  assert.ok(locked.lockedUntil !== undefined);

  const cleared = await credentials.clearFailedAttempts(userId, at);
  assert.equal(cleared.failedAttempts, 0);
  assert.equal(cleared.lockedUntil, undefined);

  // A reset writes a fresh row: new hash, counter at zero, no lock.
  await credentials.lockAccount(userId, new Date(Date.now() + 60_000).toISOString());
  const reset = await credentials.saveCredential({ userId, passwordHash: "hash-two", at });
  assert.equal(reset.passwordHash, "hash-two");
  assert.equal(reset.failedAttempts, 0);
  assert.equal(reset.lockedUntil, undefined);
});

test("a one-time code is spent exactly once and survives no reset", {
  skip: SKIP_REASON,
}, async () => {
  const { challenges } = ports();
  const email = "code@example.test";
  const hmacKey = "test-secret";
  const now = (): Date => new Date();

  const issued = await challenges.issue({ normalizedEmail: email, purpose: "login", now, hmacKey });

  const verified = await challenges.consume({
    normalizedEmail: email,
    purpose: "login",
    code: issued.code,
    now,
    hmacKey,
  });
  assert.deepEqual(verified, { status: "verified", challengeId: issued.challengeId });

  // Replay: the row is consumed, so the lookup finds nothing live.
  const replayed = await challenges.consume({
    normalizedEmail: email,
    purpose: "login",
    code: issued.code,
    now,
    hmacKey,
  });
  assert.deepEqual(replayed, { status: "rejected" });

  // A reset invalidates every outstanding code for the address.
  const second = await challenges.issue({
    normalizedEmail: email,
    purpose: "password_reset",
    now,
    hmacKey,
  });
  await challenges.invalidateAll(email);
  assert.deepEqual(
    await challenges.consume({
      normalizedEmail: email,
      purpose: "password_reset",
      code: second.code,
      now,
      hmacKey,
    }),
    { status: "rejected" },
  );
});

// ---------------------------------------------------------------------------
// The control plane (D6) — sessions, lanes, plan, activity
// ---------------------------------------------------------------------------

/** A live member of an existing workspace, added beside the owner. */
const addMember = async (workspaceId: WorkspaceId, role: WorkspaceRole): Promise<UserId> => {
  const userId = randomUUID() as UserId;
  await db().query("insert into users (id, email, display_name) values ($1, $2, $3)", [
    userId,
    `${userId}@example.test`,
    "Second Member",
  ]);
  await inWorkspace(workspaceId, (client) =>
    client.query(
      `insert into memberships (id, workspace_id, user_id, role) values ($1, $2, $3, $4)`,
      [randomUUID(), workspaceId, userId, role],
    ),
  );
  return userId;
};

const newSession = (options: {
  readonly workspaceId: WorkspaceId;
  readonly createdBy: UserId;
  readonly role?: WorkspaceRole;
}): StoredSession => ({
  sessionId: randomUUID() as SessionId,
  workspaceId: options.workspaceId,
  goal: "ship the durable control plane",
  baseCommit: "0123456789abcdef0123456789abcdef01234567",
  state: "open",
  createdBy: options.createdBy,
  createdAt: new Date().toISOString(),
});

const creator = (
  session: StoredSession,
  userId: UserId,
  role: WorkspaceRole = "owner",
): StoredSessionParticipant => ({
  sessionId: session.sessionId,
  workspaceId: session.workspaceId,
  userId,
  joinedAsRole: role,
  joinedAt: session.createdAt,
});

test("a session is created with its creator in one transaction and survives a new pool", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });

  const session = newSession({ workspaceId, createdBy: owner });
  assert.equal(await ports().sessions.createSession(session, creator(session, owner)), true);

  // A DIFFERENT pool and a different adapter set: this is what a restart does,
  // and it is the whole point of D6. Before it, the row existed only in a map.
  // The pool carries the same `search_path` the suite's schema needs — without
  // it this would look at `public` and prove nothing about the row.
  const fresh = new Pool({ connectionString: DATABASE_URL, options: `-c search_path=${schema}` });
  try {
    const reopened = await createPostgresPorts({ pool: fresh }).sessions.findSession(
      workspaceId,
      session.sessionId,
    );
    assert.equal(reopened?.goal, session.goal);
    assert.equal(reopened?.state, "open");
    assert.equal(reopened?.closedAt, undefined);
  } finally {
    await fresh.end();
  }

  // The creator is a participant, so the session is joinable and visible.
  const participants = await ports().sessions.listParticipants(workspaceId, session.sessionId);
  assert.equal(participants.length, 1);
  assert.equal(participants[0]?.userId, owner);
  assert.equal(participants[0]?.joinedAsRole, "owner");
});

test("a refused session create writes neither row", { skip: SKIP_REASON }, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });

  const session = newSession({ workspaceId, createdBy: owner });
  assert.equal(await ports().sessions.createSession(session, creator(session, owner)), true);

  const other = randomUUID() as UserId;
  await addMember(workspaceId, "editor");
  assert.equal(
    await ports().sessions.createSession(session, creator(session, other, "editor")),
    false,
  );

  // Still exactly one participant: the refused create did not add a second one
  // to the existing session, which is what two separate statements would do.
  const participants = await ports().sessions.listParticipants(workspaceId, session.sessionId);
  assert.equal(participants.length, 1);
  assert.equal(participants[0]?.userId, owner);
});

test("ending a session is idempotent and keeps the first closing time", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });
  const session = newSession({ workspaceId, createdBy: owner });
  await ports().sessions.createSession(session, creator(session, owner));

  const first = "2026-02-01T10:00:00.000Z";
  const second = "2026-02-01T11:00:00.000Z";
  const closed = await ports().sessions.closeSession(workspaceId, session.sessionId, first);
  assert.equal(closed?.state, "closed");
  assert.equal(closed?.closedAt, first);

  const again = await ports().sessions.closeSession(workspaceId, session.sessionId, second);
  assert.equal(again?.state, "closed");
  assert.equal(again?.closedAt, first, "a retried end must not re-date the moment it ended");

  assert.equal(
    await ports().sessions.closeSession(workspaceId, randomUUID() as SessionId, first),
    undefined,
  );
});

test("re-adding a removed participant reactivates the one row", { skip: SKIP_REASON }, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });
  const guest = await addMember(workspaceId, "editor");
  const session = newSession({ workspaceId, createdBy: owner });
  await ports().sessions.createSession(session, creator(session, owner));

  const { sessions } = ports();
  assert.equal(await sessions.addParticipant(creator(session, guest, "editor")), true);
  // A second add while the row is live is refused, not a silent re-join.
  assert.equal(await sessions.addParticipant(creator(session, guest, "editor")), false);

  await sessions.removeParticipant(
    workspaceId,
    session.sessionId,
    guest,
    "2026-02-01T10:00:00.000Z",
  );
  assert.ok(
    (await sessions.findParticipant(workspaceId, session.sessionId, guest))?.removedAt !==
      undefined,
  );

  // Reactivation: one row, removed_at cleared, role taken from the new input.
  assert.equal(await sessions.addParticipant(creator(session, guest, "viewer")), true);
  const reactivated = await sessions.findParticipant(workspaceId, session.sessionId, guest);
  assert.equal(reactivated?.removedAt, undefined);
  assert.equal(reactivated?.joinedAsRole, "viewer");

  const count = await inWorkspace(workspaceId, (client) =>
    client.query<{ count: string }>(
      "select count(*) from session_participants where session_id = $1",
      [session.sessionId],
    ),
  );
  assert.equal(count.rows[0]?.count, "2", "one row per (session, user), never a second");
});

test("a session in one workspace is invisible from another", { skip: SKIP_REASON }, async () => {
  const first = randomUUID() as UserId;
  const firstWorkspace = randomUUID() as WorkspaceId;
  await seed({ userId: first, workspaceId: firstWorkspace, role: "owner" });
  const second = randomUUID() as UserId;
  const secondWorkspace = randomUUID() as WorkspaceId;
  await seed({ userId: second, workspaceId: secondWorkspace, role: "owner" });

  const session = newSession({ workspaceId: firstWorkspace, createdBy: first });
  await ports().sessions.createSession(session, creator(session, first));

  // The row exists; the policy is what hides it. Without the tenant predicate in
  // the WHERE clause this read would return it and the API would leak a goal.
  assert.equal(await ports().sessions.findSession(secondWorkspace, session.sessionId), undefined);
  assert.deepEqual(await ports().sessions.listSessions(secondWorkspace), []);
  assert.ok((await ports().sessions.findSession(firstWorkspace, session.sessionId)) !== undefined);
});

test("a lane reports activity and the engine keeps its own state", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });
  const session = newSession({ workspaceId, createdBy: owner });
  await ports().sessions.createSession(session, creator(session, owner));

  const { lanes } = ports();
  const laneId = randomUUID() as LaneId;
  const capabilities = agentCapabilitiesSchema.parse({
    structuredEvents: true,
    approvals: false,
    cancellation: true,
    resume: true,
    hooks: false,
    modelSelection: true,
    transcriptExport: true,
    localOnly: true,
  });
  assert.equal(
    await lanes.saveLane({
      laneId,
      workspaceId,
      sessionId: session.sessionId,
      actorId: owner,
      providerId: providerIdSchema.parse("claude-code"),
      capabilities,
      agentStatus: "idle",
      coordinationState: "active",
      joinedAt: new Date().toISOString(),
    }),
    true,
  );
  assert.equal(
    await lanes.saveLane({
      laneId,
      workspaceId,
      sessionId: session.sessionId,
      actorId: owner,
      providerId: providerIdSchema.parse("claude-code"),
      capabilities,
      agentStatus: "idle",
      coordinationState: "active",
      joinedAt: new Date().toISOString(),
    }),
    false,
    "a lane id is claimed once",
  );

  const working = await lanes.setLaneAgentStatus(
    workspaceId,
    laneId,
    "working",
    new Date().toISOString(),
  );
  assert.equal(working?.agentStatus, "working");
  // The engine's column is untouched by a heartbeat — the reason 0010 keeps two.
  assert.equal(working?.coordinationState, "active");
  // The capability document round-trips through jsonb as the same set.
  assert.deepEqual(working?.capabilities, capabilities);

  const left = await lanes.markLaneLeft(workspaceId, laneId, "2026-02-01T10:00:00.000Z");
  assert.equal(left?.leftAt, "2026-02-01T10:00:00.000Z");
  const leftAgain = await lanes.markLaneLeft(workspaceId, laneId, "2026-02-01T11:00:00.000Z");
  assert.equal(leftAgain?.leftAt, "2026-02-01T10:00:00.000Z");

  // A heartbeat that was in flight when the lane left must not revive it.
  assert.equal(
    await lanes.setLaneAgentStatus(workspaceId, laneId, "working", new Date().toISOString()),
    undefined,
  );
});

test("a plan step is replaced only by the version that read it", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });
  const session = newSession({ workspaceId, createdBy: owner });
  await ports().sessions.createSession(session, creator(session, owner));

  const { plan } = ports();
  const stepId = randomUUID() as PlanStepId;
  const at = new Date().toISOString();
  assert.equal(
    await plan.createStep({
      stepId,
      workspaceId,
      sessionId: session.sessionId,
      ordinal: 0,
      title: "first",
      state: "pending",
      version: 1,
      createdBy: owner,
      createdAt: at,
      updatedAt: at,
    }),
    true,
  );

  const current = await plan.findStep(workspaceId, stepId);
  assert.equal(current?.version, 1);
  assert.ok(current !== undefined, "the step that was just created must be readable");
  if (current === undefined) return;

  const winner = await plan.replaceStep(
    { ...current, title: "renamed", version: 2, updatedAt: at },
    1,
  );
  assert.equal(winner?.version, 2);

  // The loser wrote against version 1, which is no longer on the row. Zero rows
  // is `undefined` — never a silent overwrite.
  const loser = await plan.replaceStep(
    { ...current, title: "the other edit", version: 2, updatedAt: at },
    1,
  );
  assert.equal(loser, undefined);

  const stored = await plan.findStep(workspaceId, stepId);
  assert.equal(stored?.title, "renamed");
  assert.equal(stored?.version, 2);
});

test("two steps may share an ordinal and still list in a total order", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });
  const session = newSession({ workspaceId, createdBy: owner });
  await ports().sessions.createSession(session, creator(session, owner));

  const { plan } = ports();
  const at = new Date().toISOString();
  const ids = [randomUUID(), randomUUID(), randomUUID()].map((id) => id as PlanStepId);
  for (const [index, stepId] of ids.entries()) {
    await plan.createStep({
      stepId,
      workspaceId,
      sessionId: session.sessionId,
      ordinal: index === 2 ? 0 : index,
      title: `step ${index}`,
      state: "pending",
      version: 1,
      createdBy: owner,
      createdAt: at,
      updatedAt: at,
    });
  }

  const listed = await plan.listSteps(workspaceId, session.sessionId);
  assert.equal(listed.length, 3);
  // Ordinal 0 twice, ordered by id — the `(ordinal, id)` total order 0010
  // documents. A unique ordinal would have made the third insert fail.
  assert.deepEqual(
    listed.slice(0, 2).map((step) => step.ordinal),
    [0, 0],
  );
  assert.ok((listed[0]?.stepId as string) < (listed[1]?.stepId as string));
});

test("the cycle check runs inside the insert's transaction", { skip: SKIP_REASON }, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });
  const session = newSession({ workspaceId, createdBy: owner });
  await ports().sessions.createSession(session, creator(session, owner));

  const { plan } = ports();
  const at = new Date().toISOString();
  const a = randomUUID() as PlanStepId;
  const b = randomUUID() as PlanStepId;
  for (const stepId of [a, b]) {
    await plan.createStep({
      stepId,
      workspaceId,
      sessionId: session.sessionId,
      ordinal: 0,
      title: stepId,
      state: "pending",
      version: 1,
      createdBy: owner,
      createdAt: at,
      updatedAt: at,
    });
  }

  const edge = (stepId: PlanStepId, dependsOnStepId: PlanStepId): StoredStepDependency => ({
    workspaceId,
    sessionId: session.sessionId,
    stepId,
    dependsOnStepId,
    createdAt: at,
  });
  // The predicate is the service's `wouldCreateCycle`, reproduced here: an edge
  // closes a cycle when its dependency already depends on it.
  const createsCycle =
    (stepId: PlanStepId, dependsOnStepId: PlanStepId) =>
    (existing: readonly StoredStepDependency[]): boolean => {
      const dependsOn = new Map<string, string[]>();
      for (const stored of existing) {
        dependsOn.set(stored.stepId, [
          ...(dependsOn.get(stored.stepId) ?? []),
          stored.dependsOnStepId,
        ]);
      }
      const seen = new Set<string>();
      const stack = [dependsOnStepId as string];
      while (stack.length > 0) {
        const current = stack.pop() as string;
        if (current === stepId) return true;
        if (seen.has(current)) continue;
        seen.add(current);
        for (const next of dependsOn.get(current) ?? []) stack.push(next);
      }
      return false;
    };

  assert.equal(await plan.addDependency(edge(a, b), createsCycle(a, b)), "added");
  // B waits for A. Making A wait for B closes the loop, and the refusal comes
  // from the same transaction that would have inserted it.
  assert.equal(await plan.addDependency(edge(b, a), createsCycle(b, a)), "cycle");
  assert.equal(await plan.addDependency(edge(a, b), createsCycle(a, b)), "exists");

  const stored = await plan.listDependencies(workspaceId, session.sessionId);
  assert.equal(stored.length, 1, "the refused edge was never stored");

  await plan.removeDependency(workspaceId, session.sessionId, a, b);
  assert.equal((await plan.listDependencies(workspaceId, session.sessionId)).length, 0);
  // Idempotent: removing an edge that is not there changes nothing.
  await plan.removeDependency(workspaceId, session.sessionId, a, b);
});

test("two opposite edges cannot both be stored", { skip: SKIP_REASON }, async () => {
  // The race the lock closes. Both callers build the same graph and ask whether
  // their edge closes a cycle; without serialization both reads can miss the
  // other's edge and both inserts succeed, leaving a plan with a cycle the
  // service believes it refused. With the lock the second read always sees the
  // first edge, so the answer is deterministic: one `added`, one `cycle`.
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });
  const session = newSession({ workspaceId, createdBy: owner });
  await ports().sessions.createSession(session, creator(session, owner));

  const { plan } = ports();
  const at = new Date().toISOString();
  const a = randomUUID() as PlanStepId;
  const b = randomUUID() as PlanStepId;
  for (const stepId of [a, b]) {
    await plan.createStep({
      stepId,
      workspaceId,
      sessionId: session.sessionId,
      ordinal: 0,
      title: stepId,
      state: "pending",
      version: 1,
      createdBy: owner,
      createdAt: at,
      updatedAt: at,
    });
  }

  const realCycleRule =
    (stepId: PlanStepId, dependsOnStepId: PlanStepId) =>
    (existing: readonly StoredStepDependency[]): boolean => {
      const dependsOn = new Map<string, string[]>();
      for (const stored of existing) {
        dependsOn.set(stored.stepId, [
          ...(dependsOn.get(stored.stepId) ?? []),
          stored.dependsOnStepId,
        ]);
      }
      const seen = new Set<string>();
      const stack = [dependsOnStepId as string];
      while (stack.length > 0) {
        const current = stack.pop() as string;
        if (current === stepId) return true;
        if (seen.has(current)) continue;
        seen.add(current);
        for (const next of dependsOn.get(current) ?? []) stack.push(next);
      }
      return false;
    };

  const [first, second] = await Promise.all([
    plan.addDependency(
      { workspaceId, sessionId: session.sessionId, stepId: a, dependsOnStepId: b, createdAt: at },
      realCycleRule(a, b),
    ),
    plan.addDependency(
      { workspaceId, sessionId: session.sessionId, stepId: b, dependsOnStepId: a, createdAt: at },
      realCycleRule(b, a),
    ),
  ]);

  assert.deepEqual([first, second].sort(), ["added", "cycle"]);
  assert.equal((await plan.listDependencies(workspaceId, session.sessionId)).length, 1);
});

test("the activity log allocates a gapless workspace sequence under concurrency", {
  skip: SKIP_REASON,
}, async () => {
  // Five concurrent appends, five separate connections. Without the advisory
  // lock they all read the same maximum and four of them die on the unique
  // constraint — or worse, a retry loop burns a gap.
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });

  const { activity } = ports();
  const at = new Date().toISOString();
  const results = await Promise.all(
    Array.from({ length: 5 }, (_, index) =>
      activity.append({
        outboxId: randomUUID(),
        eventId: randomUUID(),
        workspaceId,
        actorId: owner,
        type: "workspace.member.added",
        schemaVersion: 1,
        payload: { index },
        occurredAt: at,
      }),
    ),
  );

  assert.deepEqual(
    results.map((result) => result.status),
    ["appended", "appended", "appended", "appended", "appended"],
  );
  const sequences = results
    .map((result) => (result.status === "appended" ? result.event.workspaceSequence : -1))
    .sort((left, right) => left - right);
  assert.deepEqual(sequences, [1, 2, 3, 4, 5], "no collision and no gap");
  assert.equal(await activity.latestSequence(workspaceId), 5);
});

test("the session sequence is validated against the stored log, not assigned", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });
  const session = newSession({ workspaceId, createdBy: owner });
  await ports().sessions.createSession(session, creator(session, owner));

  const { activity } = ports();
  const at = new Date().toISOString();
  const append = (sessionSequence: number) =>
    activity.append({
      outboxId: randomUUID(),
      eventId: randomUUID(),
      workspaceId,
      sessionId: session.sessionId,
      actorId: owner,
      type: "plan.step.created",
      schemaVersion: 1,
      sessionSequence,
      payload: { sessionSequence },
      occurredAt: at,
    });

  assert.equal((await append(1)).status, "appended");
  assert.equal((await append(2)).status, "appended");
  // Skipping a number is refused with the number the log wanted, which is what
  // the engine's `applyEvents` would throw for.
  assert.deepEqual(await append(4), { status: "session-sequence", expected: 3 });
  assert.equal(await activity.latestSessionSequence(workspaceId, session.sessionId), 2);
  // The workspace cursor kept counting through the refusal: nothing was written.
  assert.equal(await activity.latestSequence(workspaceId), 2);
});

test("a retried event is a duplicate and a reused id is a collision", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });
  const session = newSession({ workspaceId, createdBy: owner });
  await ports().sessions.createSession(session, creator(session, owner));

  const { activity } = ports();
  const eventId = randomUUID();
  const at = new Date().toISOString();
  const input = {
    outboxId: randomUUID(),
    eventId,
    workspaceId,
    sessionId: session.sessionId,
    actorId: owner,
    type: "plan.step.created",
    schemaVersion: 1,
    sessionSequence: 1,
    payload: { nested: { b: 2, a: 1 }, list: [1, 2] },
    occurredAt: at,
  };

  assert.equal((await activity.append(input)).status, "appended");

  // The same event again, with the payload written in a DIFFERENT key order.
  // jsonb does not preserve key order, so a `JSON.stringify` comparison would
  // call this a collision; `payload = $7::jsonb` is the store's own equality.
  const retried = await activity.append({
    ...input,
    outboxId: randomUUID(),
    payload: { list: [1, 2], nested: { a: 1, b: 2 } },
  });
  assert.equal(retried.status, "duplicate");

  const reused = await activity.append({ ...input, payload: { something: "else" } });
  assert.equal(reused.status, "event-id-reused");

  // One event, one queue row: the retry did not enqueue a second delivery.
  const outbox = await activity.listOutbox(workspaceId);
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0]?.status, "pending");
  assert.equal(outbox[0]?.eventId, eventId);
});

test("a cursor reads forward without filling gaps", { skip: SKIP_REASON }, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });

  const { activity } = ports();
  const at = new Date().toISOString();
  for (let index = 0; index < 4; index += 1) {
    await activity.append({
      outboxId: randomUUID(),
      eventId: randomUUID(),
      workspaceId,
      actorId: owner,
      type: "workspace.member.added",
      schemaVersion: 1,
      payload: { index },
      occurredAt: at,
    });
  }

  const page = await activity.eventsAfter(workspaceId, 1, 2);
  assert.deepEqual(
    page.map((event) => event.workspaceSequence),
    [2, 3],
  );
  assert.deepEqual(await activity.eventsAfter(workspaceId, 4, 10), []);
  // The payload survives the round trip as JSON, not as a string.
  assert.deepEqual(page[0]?.payload, { index: 1 });
});

test("the outbox moves a row forward and refuses to move a delivered one", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });

  const { activity } = ports();
  const outboxId = randomUUID();
  await activity.append({
    outboxId,
    eventId: randomUUID(),
    workspaceId,
    actorId: owner,
    type: "workspace.member.added",
    schemaVersion: 1,
    payload: {},
    occurredAt: new Date().toISOString(),
  });

  const failedAt = new Date(Date.now() + 30_000).toISOString();
  assert.equal(await activity.markFailed(workspaceId, outboxId, "sink_timeout", failedAt), true);
  const failed = await activity.listOutbox(workspaceId, { status: "failed" });
  assert.equal(failed.length, 1);
  assert.equal(failed[0]?.attempts, 1);
  assert.equal(failed[0]?.lastErrorCode, "sink_timeout");

  const deliveredAt = new Date().toISOString();
  assert.equal(await activity.markDelivered(workspaceId, outboxId, deliveredAt), true);
  assert.equal(
    await activity.markDelivered(workspaceId, outboxId, deliveredAt),
    false,
    "a second delivery changes nothing",
  );
  // A delivered row cannot be marked failed: `outbox_events` refuses a failed
  // status that still carries a delivery stamp, so the guard is in the statement.
  assert.equal(await activity.markFailed(workspaceId, outboxId, "late", failedAt), false);

  const pending = await activity.listOutbox(workspaceId, { status: "pending" });
  assert.deepEqual(pending, []);
});

// ---------------------------------------------------------------------------
// Comments (CP3.4a)
// ---------------------------------------------------------------------------

const newComment = (options: {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly createdBy: UserId;
  readonly anchor: StoredComment["anchor"];
  readonly body?: string;
}): StoredComment => ({
  commentId: randomUUID() as CommentId,
  workspaceId: options.workspaceId,
  sessionId: options.sessionId,
  anchor: options.anchor,
  body: options.body ?? "this step is wrong",
  createdBy: options.createdBy,
  createdAt: new Date().toISOString(),
});

test("a comment round-trips with every anchor kind and resolves once", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });
  const session = newSession({ workspaceId, createdBy: owner });
  await ports().sessions.createSession(session, creator(session, owner));

  const { plan, comments } = ports();
  const stepId = randomUUID() as PlanStepId;
  const at = new Date().toISOString();
  await plan.createStep({
    stepId,
    workspaceId,
    sessionId: session.sessionId,
    ordinal: 0,
    title: "first",
    state: "pending",
    version: 1,
    createdBy: owner,
    createdAt: at,
    updatedAt: at,
  });

  const onStep = newComment({
    workspaceId,
    sessionId: session.sessionId,
    createdBy: owner,
    anchor: { kind: "plan_step", stepId, stepVersion: 1 },
  });
  const onPath = newComment({
    workspaceId,
    sessionId: session.sessionId,
    createdBy: owner,
    anchor: {
      kind: "path",
      path: "src/index.ts",
      commit: "0123456789abcdef0123456789abcdef01234567",
    },
    body: "this branch is never taken",
  });

  assert.equal(await comments.create(onStep), true);
  assert.equal(await comments.create(onPath), true);
  // The id is the primary key, so a second create with the same id is refused
  // rather than replacing the first comment.
  assert.equal(await comments.create(onStep), false);

  const found = await comments.find(workspaceId, onStep.commentId);
  assert.deepEqual(found?.anchor, { kind: "plan_step", stepId, stepVersion: 1 });
  assert.equal(found?.body, "this step is wrong");
  assert.equal(found?.resolvedAt, undefined);

  const listed = await comments.list(workspaceId, session.sessionId);
  assert.equal(listed.length, 2);
  // The path anchor's two columns come back as one union member, which is the
  // mapping a per-kind check constraint makes safe.
  assert.deepEqual(listed.map((comment) => comment.anchor.kind).sort(), ["path", "plan_step"]);

  const resolvedAt = "2026-03-01T10:00:00.000Z";
  const resolved = await comments.resolve(workspaceId, onStep.commentId, resolvedAt, owner);
  assert.equal(resolved?.resolvedAt, resolvedAt);
  assert.equal(resolved?.resolvedBy, owner);

  // A second resolution keeps the first: who settled it, and when, is a fact.
  const again = await comments.resolve(
    workspaceId,
    onStep.commentId,
    "2026-03-01T11:00:00.000Z",
    owner,
  );
  assert.equal(again?.resolvedAt, resolvedAt);

  // Hidden by default, visible when asked, and filterable by step.
  assert.equal((await comments.list(workspaceId, session.sessionId)).length, 1);
  assert.equal(
    (await comments.list(workspaceId, session.sessionId, { includeResolved: true })).length,
    2,
  );
  const byStep = await comments.list(workspaceId, session.sessionId, {
    stepId,
    includeResolved: true,
  });
  assert.deepEqual(
    byStep.map((comment) => comment.commentId),
    [onStep.commentId],
  );
});

test("a comment in one workspace is invisible from another", { skip: SKIP_REASON }, async () => {
  const first = randomUUID() as UserId;
  const firstWorkspace = randomUUID() as WorkspaceId;
  await seed({ userId: first, workspaceId: firstWorkspace, role: "owner" });
  const second = randomUUID() as UserId;
  const secondWorkspace = randomUUID() as WorkspaceId;
  await seed({ userId: second, workspaceId: secondWorkspace, role: "owner" });

  const session = newSession({ workspaceId: firstWorkspace, createdBy: first });
  await ports().sessions.createSession(session, creator(session, first));
  const comment = newComment({
    workspaceId: firstWorkspace,
    sessionId: session.sessionId,
    createdBy: first,
    anchor: {
      kind: "path",
      path: "src/index.ts",
      commit: "0123456789abcdef0123456789abcdef01234567",
    },
  });
  assert.equal(await ports().comments.create(comment), true);

  // The row exists; the tenant predicate is what hides it. Without the policy
  // this read would return it and the API would leak a remark.
  assert.equal(await ports().comments.find(secondWorkspace, comment.commentId), undefined);
  assert.deepEqual(await ports().comments.list(secondWorkspace, session.sessionId), []);
  assert.ok((await ports().comments.find(firstWorkspace, comment.commentId)) !== undefined);
});

test("the table refuses an anchor that is not exactly one kind", {
  skip: SKIP_REASON,
}, async () => {
  // The check constraint is the reason the adapter can map columns straight onto
  // a discriminated union. A row carrying a step id AND a path is not a shape
  // the reader could interpret, so the table refuses it rather than letting one
  // be written and read back as whichever branch the switch happens to hit.
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });
  const session = newSession({ workspaceId, createdBy: owner });
  await ports().sessions.createSession(session, creator(session, owner));

  await assert.rejects(
    inWorkspace(workspaceId, (client) =>
      client.query(
        `insert into comments (id, workspace_id, session_id, anchor_kind, anchor_step_id,
                               anchor_step_version, anchor_path, anchor_commit, body, created_by)
         values ($1, $2, $3, 'plan_step', $4, 1, 'src/index.ts', $5, 'two kinds at once', $6)`,
        [
          randomUUID(),
          workspaceId,
          session.sessionId,
          randomUUID(),
          "0123456789abcdef0123456789abcdef01234567",
          owner,
        ],
      ),
    ),
    /check constraint|violates/i,
  );
});

// ---------------------------------------------------------------------------
// Presence (CP3.4b)
// ---------------------------------------------------------------------------

test("a heartbeat upserts one row and expiry is a predicate", { skip: SKIP_REASON }, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });
  const session = newSession({ workspaceId, createdBy: owner });
  await ports().sessions.createSession(session, creator(session, owner));

  const { presence } = ports();
  const first = "2026-01-01T00:00:00.000Z";
  const expires = "2026-01-01T00:00:30.000Z";

  await presence.touch({
    workspaceId,
    userId: owner,
    sessionId: session.sessionId,
    path: "src/index.ts",
    seenAt: first,
    expiresAt: expires,
  });
  // A second beat on the same channel. If the adapter inserted, this would be a
  // unique violation — and if it silently replaced by id, the table would still
  // hold two rows for one person.
  const second = "2026-01-01T00:00:10.000Z";
  const beaten = await presence.touch({
    workspaceId,
    userId: owner,
    sessionId: session.sessionId,
    path: "src/other.ts",
    seenAt: second,
    expiresAt: "2026-01-01T00:00:40.000Z",
  });
  assert.equal(beaten.seenAt, second);
  assert.equal(beaten.path, "src/other.ts");

  const rows = await inWorkspace(workspaceId, (client) =>
    client.query<{ count: string }>("select count(*) from presence where workspace_id = $1", [
      workspaceId,
    ]),
  );
  assert.equal(rows.rows[0]?.count, "1", "a heartbeat updates, it does not accumulate");

  // Live before the deadline...
  const live = await presence.list(workspaceId, {
    at: "2026-01-01T00:00:35.000Z",
    sessionId: session.sessionId,
    limit: 10,
  });
  assert.equal(live.length, 1);
  assert.equal(live[0]?.path, "src/other.ts");

  // ...and not after it. Nothing ran to make that true: the row is still there
  // and the predicate stopped matching it.
  const expired = await presence.list(workspaceId, {
    at: "2026-01-01T00:00:41.000Z",
    sessionId: session.sessionId,
    limit: 10,
  });
  assert.deepEqual(expired, []);

  const stillThere = await inWorkspace(workspaceId, (client) =>
    client.query<{ count: string }>("select count(*) from presence where workspace_id = $1", [
      workspaceId,
    ]),
  );
  assert.equal(stillThere.rows[0]?.count, "1", "expiry does not delete: it stops matching");
});

test("a workspace-wide lease and a session lease are two channels", {
  skip: SKIP_REASON,
}, async () => {
  const owner = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId: owner, workspaceId, role: "owner" });
  const session = newSession({ workspaceId, createdBy: owner });
  await ports().sessions.createSession(session, creator(session, owner));

  const { presence } = ports();
  const at = "2026-01-01T00:00:00.000Z";
  const until = "2026-01-01T00:00:30.000Z";
  await presence.touch({ workspaceId, userId: owner, seenAt: at, expiresAt: until });
  await presence.touch({
    workspaceId,
    userId: owner,
    sessionId: session.sessionId,
    seenAt: at,
    expiresAt: until,
  });

  // Two rows, because the two partial unique indexes cover different cases: a
  // single `unique (…, session_id)` would let a user accumulate workspace-wide
  // rows, since Postgres treats NULLs as distinct.
  const all = await presence.list(workspaceId, { at, limit: 10 });
  assert.equal(all.length, 2);

  const inSession = await presence.list(workspaceId, {
    at,
    sessionId: session.sessionId,
    limit: 10,
  });
  assert.equal(inSession.length, 1);
  assert.equal(inSession[0]?.sessionId, session.sessionId);
});

test("presence in one workspace is invisible from another", { skip: SKIP_REASON }, async () => {
  const first = randomUUID() as UserId;
  const firstWorkspace = randomUUID() as WorkspaceId;
  await seed({ userId: first, workspaceId: firstWorkspace, role: "owner" });
  const second = randomUUID() as UserId;
  const secondWorkspace = randomUUID() as WorkspaceId;
  await seed({ userId: second, workspaceId: secondWorkspace, role: "owner" });

  const { presence } = ports();
  await presence.touch({
    workspaceId: firstWorkspace,
    userId: first,
    seenAt: "2026-01-01T00:00:00.000Z",
    expiresAt: "2026-01-01T00:00:30.000Z",
  });

  assert.deepEqual(
    await presence.list(secondWorkspace, { at: "2026-01-01T00:00:10.000Z", limit: 10 }),
    [],
  );
  assert.equal(
    (await presence.list(firstWorkspace, { at: "2026-01-01T00:00:10.000Z", limit: 10 })).length,
    1,
  );
});

// ---------------------------------------------------------------------------
// Migration 0014 — the lane index, and a session without an engine number
// ---------------------------------------------------------------------------

test("the lane index exists, so a lane's history is not a workspace scan", {
  skip: SKIP_REASON,
}, async () => {
  const rows = await db().query<{ indexdef: string }>(
    `select indexdef from pg_indexes
       where schemaname = current_schema()
         and tablename = 'activity_events'
         and indexname = 'activity_events_lane_sequence_idx'`,
  );
  assert.equal(rows.rowCount, 1, "migration 0014 did not apply");
  assert.match(String(rows.rows[0]?.indexdef), /where \(lane_id is not null\)/i);
});

test("a session-bound row with no engine number is accepted, and a sequence without a session is not", {
  skip: SKIP_REASON,
}, async () => {
  const userId = randomUUID() as UserId;
  const workspaceId = randomUUID() as WorkspaceId;
  await seed({ userId, workspaceId, role: "owner" });

  const sessionId = randomUUID();
  await db().query(
    `insert into sessions (id, workspace_id, goal, base_commit, created_by)
     values ($1, $2, 'migration 0014', $3, $4)`,
    [sessionId, workspaceId, "a".repeat(40), userId],
  );

  // The row an agent event writes: a session, no position in the engine's log.
  // Before 0014 the paired check refused this, so every lane write failed
  // against Postgres while the in-memory port accepted it.
  await db().query(
    `insert into activity_events
       (id, workspace_id, session_id, actor_id, type, schema_version, workspace_sequence, payload, occurred_at)
     values ($1, $2, $3, $4, 'agent.progress_summary', 1, 1, '{}'::jsonb, now())`,
    [randomUUID(), workspaceId, sessionId, userId],
  );

  // The rule that was kept: a number still cannot exist without a session.
  await assert.rejects(
    db().query(
      `insert into activity_events
         (id, workspace_id, session_id, session_sequence, actor_id, type, schema_version, workspace_sequence, payload, occurred_at)
       values ($1, $2, null, 3, $3, 'agent.progress_summary', 1, 2, '{}'::jsonb, now())`,
      [randomUUID(), workspaceId, userId],
    ),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "23514", "the check did not refuse it");
      return true;
    },
  );
});
