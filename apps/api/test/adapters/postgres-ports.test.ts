import assert from "node:assert/strict";
import test from "node:test";
import type { UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import { Pool, type QueryResult } from "pg";
import { createPostgresPorts, type PostgresPorts } from "../../src/adapters/postgres.ts";
import { otpCodeHmac } from "../../src/credentials/otp.ts";
import type { StoredAuditEvent, StoredInvitation } from "../../src/ports.ts";

/**
 * The adapter surface, proved without a database.
 *
 * No Postgres runs on this machine, so every `DATABASE_URL`-gated test skips.
 * What that leaves unproven is the behaviour of the server; what it leaves
 * provable is the part most likely to be wrong — which statement the adapter
 * emits, with which parameters, inside which context. A recording fake is
 * enough for that, and an edit that drops a workspace setting, swaps two
 * parameters, or moves a guard out of a WHERE clause fails here instead of
 * silently returning zero rows in production.
 *
 * The context settings are the load-bearing assertions. Migration 0005 makes
 * `memberships`, `invitations`, `audit_events` and `repository_links` fail
 * closed without `codehaven.workspace_id`; migration 0007 adds the two
 * pre-membership settings. A statement issued on `pool.query` instead of
 * inside its transaction would reach a connection with no setting at all.
 */

const USER = "11111111-1111-4111-8111-111111111111" as UserId;
const WORKSPACE = "22222222-2222-4222-8222-222222222222" as WorkspaceId;
const INVITATION_ID = "33333333-3333-4333-8333-333333333333";
const GENERATED_ID = "44444444-4444-4444-8444-444444444444";
const TOKEN_HASH = "a".repeat(64);
const NOW = "2026-01-01T00:00:00.000Z";
const LATER = "2026-01-01T00:15:00.000Z";
const HEAD = "0123456789abcdef0123456789abcdef01234567";

type Reply = { readonly rows?: readonly unknown[]; readonly rowCount?: number };
type Responder = (sql: string, values?: readonly unknown[]) => Reply;
type Call = {
  readonly sql: string;
  readonly values?: readonly unknown[] | undefined;
  readonly via: "pool" | "client";
};

type FakePool = {
  readonly pool: Pool;
  readonly calls: Call[];
  readonly releases: () => number;
};

/**
 * A pool that records every statement and answers from `respond`.
 *
 * `connect` hands back one client for the life of the fake, which is what the
 * adapter's one-transaction-per-operation discipline expects.
 */
const fakePool = (respond: Responder): FakePool => {
  const calls: Call[] = [];
  let releases = 0;

  const queryFor =
    (via: Call["via"]) =>
    async (sql: string, values?: readonly unknown[]): Promise<QueryResult> => {
      calls.push({ sql, values, via });
      const reply = respond(sql, values);
      const rows = [...(reply.rows ?? [])];
      return {
        command: "",
        rowCount: reply.rowCount ?? rows.length,
        oid: 0,
        fields: [],
        rows,
      } as unknown as QueryResult;
    };

  const client = {
    query: queryFor("client"),
    release: () => {
      releases += 1;
    },
  };

  const pool = {
    query: queryFor("pool"),
    connect: async () => client,
  };

  return { pool: pool as unknown as Pool, calls, releases: () => releases };
};

/** Everything except the transaction envelope. */
const statements = (calls: readonly Call[]): Call[] =>
  calls.filter((call) => !/^(begin|commit|rollback)$/i.test(call.sql.trim()));

/** The one `set_config` a context-scoped operation emits, if any. */
const setting = (calls: readonly Call[]): { name: string; value: unknown } | undefined => {
  const call = calls.find((entry) => entry.sql.includes("set_config"));
  if (call === undefined) {
    return undefined;
  }
  const name = /set_config\('([a-z_.]+)'/.exec(call.sql)?.[1];
  return name === undefined ? undefined : { name, value: call.values?.[0] };
};

/** The first statement that is neither the transaction envelope nor a setting. */
const body = (calls: readonly Call[]): Call => {
  const found = statements(calls).find((call) => !call.sql.includes("set_config"));
  assert.ok(found !== undefined, "the operation must issue a statement");
  return found;
};

const portsWith = (respond: Responder, options?: { nextId?: () => string }) =>
  createPostgresPorts({
    pool: fakePool(respond).pool,
    ...(options?.nextId === undefined ? {} : { nextId: options.nextId }),
  });

const invitation = (overrides: Partial<StoredInvitation> = {}): StoredInvitation => ({
  invitationId: INVITATION_ID as StoredInvitation["invitationId"],
  workspaceId: WORKSPACE,
  createdBy: USER,
  role: "editor" as WorkspaceRole,
  tokenHash: TOKEN_HASH,
  expiresAt: LATER,
  maxUses: 1,
  useCount: 0,
  ...overrides,
});

// ---------------------------------------------------------------------------
// WorkspacePort
// ---------------------------------------------------------------------------

test("createWorkspace inserts every column and leaves archived_at null", async () => {
  const fake = fakePool(() => ({ rows: [] }));
  const ports = createPostgresPorts({ pool: fake.pool });

  await ports.workspaces.createWorkspace({
    workspaceId: WORKSPACE,
    name: "Haven",
    ownerUserId: USER,
  });

  const insert = body(fake.calls);
  assert.match(insert.sql, /insert into workspaces/);
  assert.deepEqual(insert.values, [WORKSPACE, "Haven", USER, null]);
  // `workspaces` carries no policy, so no context is set for it.
  assert.equal(setting(fake.calls), undefined);
  assert.equal(insert.via, "pool");
});

test("createWorkspace binds an archive timestamp when one is present", async () => {
  const fake = fakePool(() => ({ rows: [] }));
  const ports = createPostgresPorts({ pool: fake.pool });

  await ports.workspaces.createWorkspace({
    workspaceId: WORKSPACE,
    name: "Haven",
    ownerUserId: USER,
    archivedAt: NOW,
  });

  assert.deepEqual(body(fake.calls).values, [WORKSPACE, "Haven", USER, NOW]);
});

test("findWorkspace maps a row and omits an absent archive timestamp", async () => {
  const fake = fakePool(() => ({
    rows: [{ id: WORKSPACE, name: "Haven", owner_user_id: USER, archived_at: null }],
  }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const workspace = await ports.workspaces.findWorkspace(WORKSPACE);

  assert.deepEqual(workspace, { workspaceId: WORKSPACE, name: "Haven", ownerUserId: USER });
  assert.deepEqual(body(fake.calls).values, [WORKSPACE]);
});

test("listWorkspacesForUser runs under the user setting and drops removed memberships", async () => {
  const fake = fakePool(() => ({
    rows: [{ id: WORKSPACE, name: "Haven", role: "editor" as WorkspaceRole }],
  }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const summaries = await ports.workspaces.listWorkspacesForUser(USER);

  // No single workspace context can serve a list that spans workspaces, which
  // is why migration 0007 adds the self-read policy this setting drives.
  assert.deepEqual(setting(fake.calls), { name: "codehaven.user_id", value: USER });

  const query = body(fake.calls);
  assert.match(query.sql, /join memberships/);
  assert.match(query.sql, /m\.removed_at is null/);
  assert.match(query.sql, /order by w\.id/);
  assert.deepEqual(query.values, [USER]);
  assert.deepEqual(summaries, [{ workspaceId: WORKSPACE, name: "Haven", role: "editor" }]);
});

// ---------------------------------------------------------------------------
// MembershipWritePort
// ---------------------------------------------------------------------------

test("addMembership upserts on the unique pair and clears a removal", async () => {
  const fake = fakePool(() => ({ rows: [] }));
  const ports = createPostgresPorts({ pool: fake.pool, nextId: () => GENERATED_ID });

  await ports.membershipWrites.addMembership({
    userId: USER,
    workspaceId: WORKSPACE,
    role: "viewer",
  });

  assert.deepEqual(setting(fake.calls), { name: "codehaven.workspace_id", value: WORKSPACE });

  const upsert = body(fake.calls);
  assert.match(upsert.sql, /on conflict \(workspace_id, user_id\) do update/);
  // Reactivation, not a second row: `unique (workspace_id, user_id)` makes a
  // second row impossible, so the conflict target is what re-adds a member.
  assert.match(upsert.sql, /removed_at = excluded\.removed_at/);
  assert.deepEqual(upsert.values, [GENERATED_ID, WORKSPACE, USER, "viewer", null]);
});

test("removeMembership stamps only a live membership", async () => {
  const fake = fakePool(() => ({ rows: [] }));
  const ports = createPostgresPorts({ pool: fake.pool });

  await ports.membershipWrites.removeMembership(USER, WORKSPACE, NOW);

  const update = body(fake.calls);
  assert.match(update.sql, /removed_at is null/);
  assert.deepEqual(update.values, [USER, WORKSPACE, NOW]);
});

// ---------------------------------------------------------------------------
// AuditPort
// ---------------------------------------------------------------------------

test("recordAuditEvent binds metadata as JSON and a null target when absent", async () => {
  const fake = fakePool(() => ({ rows: [] }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const event: StoredAuditEvent = {
    eventId: GENERATED_ID,
    workspaceId: WORKSPACE,
    actorUserId: USER,
    action: "invite.create",
    targetType: "invitation",
    metadata: { role: "editor", maxUses: 1 },
    createdAt: NOW,
  };
  await ports.audit.recordAuditEvent(event);

  assert.deepEqual(setting(fake.calls), { name: "codehaven.workspace_id", value: WORKSPACE });

  const insert = body(fake.calls);
  assert.match(insert.sql, /insert into audit_events/);
  // The column's jsonb type does the parsing; the adapter never concatenates
  // JSON into the statement.
  assert.match(insert.sql, /\$7::jsonb/);
  assert.deepEqual(insert.values, [
    GENERATED_ID,
    WORKSPACE,
    USER,
    "invite.create",
    "invitation",
    null,
    JSON.stringify({ role: "editor", maxUses: 1 }),
    NOW,
  ]);
});

// ---------------------------------------------------------------------------
// RepositoryLinkPort
// ---------------------------------------------------------------------------

test("findRepositoryLink reads one link in the workspace context", async () => {
  const fake = fakePool(() => ({
    rows: [
      {
        workspace_id: WORKSPACE,
        remote_url: "https://example.test/haven.git",
        default_branch: "main",
      },
    ],
  }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const link = await ports.repositoryLinks.findRepositoryLink(WORKSPACE);

  assert.deepEqual(setting(fake.calls), { name: "codehaven.workspace_id", value: WORKSPACE });
  assert.match(body(fake.calls).sql, /limit 1/);
  assert.deepEqual(link, {
    workspaceId: WORKSPACE,
    remoteUrl: "https://example.test/haven.git",
    defaultBranch: "main",
  });
});

test("findRepositoryLink answers undefined when the workspace has no link", async () => {
  const fake = fakePool(() => ({ rows: [] }));
  const ports = createPostgresPorts({ pool: fake.pool });

  assert.equal(await ports.repositoryLinks.findRepositoryLink(WORKSPACE), undefined);
});

test("saveRepositoryLink replaces the workspace's identity inside one context", async () => {
  // Two statements, one transaction, one workspace context. The delete is what
  // makes the save a replacement: the table allows several links per workspace
  // and the read takes the oldest, so an insert-only save would leave the
  // previous identity being returned for ever.
  const fake = fakePool(() => ({
    rows: [
      {
        workspace_id: WORKSPACE,
        remote_url: "github.com/codehaven/haven",
        default_branch: "main",
        confirmed_by: USER,
        confirmed_at: new Date(LATER),
        confirmed_head: HEAD,
      },
    ],
  }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const saved = await ports.repositoryLinks.saveRepositoryLink({
    workspaceId: WORKSPACE,
    remoteUrl: "github.com/codehaven/haven",
    defaultBranch: "main",
    confirmedBy: USER,
    confirmedAt: LATER,
    confirmedHead: HEAD,
  });

  assert.deepEqual(setting(fake.calls), { name: "codehaven.workspace_id", value: WORKSPACE });

  const issued = statements(fake.calls).filter((call) => !call.sql.includes("set_config"));
  const [deleted, inserted] = issued;
  assert.ok(deleted !== undefined && inserted !== undefined, "both statements must be issued");
  assert.match(deleted.sql, /^delete from repository_links where workspace_id = \$1$/);
  assert.deepEqual(deleted.values, [WORKSPACE]);
  assert.match(inserted.sql, /insert into repository_links/);
  assert.match(inserted.sql, /confirmed_by, confirmed_at, confirmed_head/);
  assert.deepEqual(inserted.values?.slice(1), [
    WORKSPACE,
    "github.com/codehaven/haven",
    "main",
    USER,
    LATER,
    HEAD,
  ]);

  assert.deepEqual(saved, {
    workspaceId: WORKSPACE,
    remoteUrl: "github.com/codehaven/haven",
    defaultBranch: "main",
    confirmedBy: USER,
    confirmedAt: LATER,
    confirmedHead: HEAD,
  });
});

test("saveRepositoryLink omits provenance a row does not carry", async () => {
  const fake = fakePool(() => ({
    rows: [
      {
        workspace_id: WORKSPACE,
        remote_url: "github.com/codehaven/haven",
        default_branch: "main",
        confirmed_by: null,
        confirmed_at: null,
        confirmed_head: null,
      },
    ],
  }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const saved = await ports.repositoryLinks.saveRepositoryLink({
    workspaceId: WORKSPACE,
    remoteUrl: "github.com/codehaven/haven",
    defaultBranch: "main",
    confirmedBy: USER,
    confirmedAt: LATER,
    confirmedHead: null,
  });

  // A null confirmation is absent, not a fabricated timestamp.
  assert.deepEqual(saved, {
    workspaceId: WORKSPACE,
    remoteUrl: "github.com/codehaven/haven",
    defaultBranch: "main",
  });
});

// ---------------------------------------------------------------------------
// InvitationPort
// ---------------------------------------------------------------------------

test("saveInvitation binds all ten columns inside the workspace context", async () => {
  const fake = fakePool(() => ({ rows: [] }));
  const ports = createPostgresPorts({ pool: fake.pool });

  await ports.invitations.saveInvitation(invitation());

  assert.deepEqual(setting(fake.calls), { name: "codehaven.workspace_id", value: WORKSPACE });

  const insert = body(fake.calls);
  assert.match(insert.sql, /insert into invitations/);
  assert.match(insert.sql, /on conflict \(id\) do update/);
  assert.deepEqual(insert.values, [
    INVITATION_ID,
    WORKSPACE,
    USER,
    TOKEN_HASH,
    "editor",
    LATER,
    1,
    0,
    null,
    null,
  ]);
});

test("listInvitations runs in the workspace context and maps every row", async () => {
  const fake = fakePool(() => ({
    rows: [
      {
        id: INVITATION_ID,
        workspace_id: WORKSPACE,
        created_by: USER,
        token_hash: TOKEN_HASH,
        role: "editor",
        expires_at: new Date(LATER),
        max_uses: 2,
        use_count: 1,
        revoked_at: null,
        accepted_at: new Date(NOW),
      },
    ],
  }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const listed = await ports.invitations.listInvitations(WORKSPACE);

  assert.deepEqual(setting(fake.calls), { name: "codehaven.workspace_id", value: WORKSPACE });
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.maxUses, 2);
  assert.equal(listed[0]?.useCount, 1);
  assert.equal(listed[0]?.acceptedAt, NOW);
  assert.equal(listed[0]?.revokedAt, undefined);
});

test("findByTokenHash runs under the token setting, never a workspace one", async () => {
  const fake = fakePool(() => ({
    rows: [
      {
        id: INVITATION_ID,
        workspace_id: WORKSPACE,
        created_by: USER,
        token_hash: TOKEN_HASH,
        role: "viewer",
        expires_at: new Date(LATER),
        max_uses: 1,
        use_count: 0,
        revoked_at: null,
        accepted_at: null,
      },
    ],
  }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const found = await ports.invitations.findByTokenHash(TOKEN_HASH);

  // The workspace is what this lookup is trying to discover, so it cannot be
  // the setting it runs under. 0007's token policy reaches exactly this row.
  assert.deepEqual(setting(fake.calls), {
    name: "codehaven.invitation_token_hash",
    value: TOKEN_HASH,
  });
  assert.equal(found?.workspaceId, WORKSPACE);
  assert.equal(found?.role, "viewer");
});

test("acceptInvitation carries every guard in the WHERE clause of one update", async () => {
  const fake = fakePool(() => ({ rows: [] }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const consumed = await ports.invitations.acceptInvitation(TOKEN_HASH, NOW);

  assert.deepEqual(setting(fake.calls), {
    name: "codehaven.invitation_token_hash",
    value: TOKEN_HASH,
  });

  const update = body(fake.calls);
  // The decision and the increment are one statement: every refusal is a
  // predicate, not a branch after a read. Zero rows is the single answer for
  // unknown, revoked, expired and exhausted.
  assert.match(update.sql, /update invitations/);
  assert.match(update.sql, /set use_count = use_count \+ 1, accepted_at = \$2/);
  assert.match(update.sql, /where token_hash = \$1/);
  assert.match(update.sql, /revoked_at is null/);
  assert.match(update.sql, /expires_at > \$2/);
  assert.match(update.sql, /use_count < max_uses/);
  assert.match(update.sql, /returning/);
  assert.deepEqual(update.values, [TOKEN_HASH, NOW]);
  assert.equal(consumed, undefined);
});

test("acceptInvitation maps the row the update returned", async () => {
  const fake = fakePool(() => ({
    rows: [
      {
        id: INVITATION_ID,
        workspace_id: WORKSPACE,
        created_by: USER,
        token_hash: TOKEN_HASH,
        role: "commenter",
        expires_at: new Date(LATER),
        max_uses: 1,
        use_count: 1,
        revoked_at: null,
        accepted_at: new Date(NOW),
      },
    ],
  }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const consumed = await ports.invitations.acceptInvitation(TOKEN_HASH, NOW);

  assert.equal(consumed?.useCount, 1);
  assert.equal(consumed?.acceptedAt, NOW);
  assert.equal(consumed?.workspaceId, WORKSPACE);
});

test("revokeInvitation runs in the workspace the caller named", async () => {
  const fake = fakePool(() => ({ rows: [] }));
  const ports = createPostgresPorts({ pool: fake.pool });

  await ports.invitations.revokeInvitation(
    WORKSPACE,
    INVITATION_ID as StoredInvitation["invitationId"],
    NOW,
  );

  // The id alone cannot establish a tenant context; without the workspace the
  // update would match no rows and report success having changed nothing.
  assert.deepEqual(setting(fake.calls), { name: "codehaven.workspace_id", value: WORKSPACE });

  const update = body(fake.calls);
  assert.match(update.sql, /revoked_at is null/);
  assert.deepEqual(update.values, [NOW, INVITATION_ID]);
});

// ---------------------------------------------------------------------------
// AccountPort
// ---------------------------------------------------------------------------

test("findByNormalizedEmail reads on the pool with no context, as the auth path must", async () => {
  const fake = fakePool(() => ({
    rows: [
      {
        id: USER,
        normalized_email: "user@example.test",
        display_name: "User",
        email_verified_at: null,
        created_at: new Date(NOW),
      },
    ],
  }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const account = await ports.accounts.findByNormalizedEmail("user@example.test");

  // Sign-in resolves an account before any workspace exists, so a policy here
  // would lock every caller out. 0005 excludes these tables on purpose.
  assert.equal(setting(fake.calls), undefined);
  assert.equal(body(fake.calls).via, "pool");
  // The lookup is an equality on 0001's existing `lower(email)` index, not on
  // a second column that would have to be kept in sync.
  assert.match(body(fake.calls).sql, /where lower\(email\) = \$1/);
  assert.equal(account?.userId, USER);
  assert.equal(account?.displayName, "User");
  assert.equal(account?.emailVerifiedAt, undefined);
  assert.equal(account?.createdAt, NOW);
});

test("createAccount stores one address and reads the normalized form back", async () => {
  const fake = fakePool(() => ({
    rows: [
      {
        id: USER,
        normalized_email: "user@example.test",
        display_name: null,
        email_verified_at: null,
        created_at: new Date(NOW),
      },
    ],
  }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const account = await ports.accounts.createAccount({
    userId: USER,
    normalizedEmail: "user@example.test",
    at: NOW,
  });

  const insert = body(fake.calls);
  assert.match(insert.sql, /insert into users \(id, email, display_name, created_at\)/);
  // The normalized address is the only form stored; `lower(email)` derives it
  // on the way out rather than a second column mirroring it.
  assert.match(insert.sql, /lower\(email\) as normalized_email/);
  assert.deepEqual(insert.values, [USER, "user@example.test", null, NOW]);
  assert.equal(account.normalizedEmail, "user@example.test");
  assert.equal(account.displayName, undefined);
});

test("markEmailVerified throws when the account is gone", async () => {
  const fake = fakePool(() => ({ rows: [] }));
  const ports = createPostgresPorts({ pool: fake.pool });

  await assert.rejects(ports.accounts.markEmailVerified(USER, NOW), /no account for user/);
});

// ---------------------------------------------------------------------------
// CredentialPort
// ---------------------------------------------------------------------------

test("saveCredential upserts and resets the throttle in the same statement", async () => {
  const fake = fakePool(() => ({
    rows: [
      {
        user_id: USER,
        password_hash: "argon2id-hash",
        password_changed_at: new Date(NOW),
        failed_attempts: 0,
        locked_until: null,
      },
    ],
  }));
  const ports = createPostgresPorts({ pool: fake.pool, nextId: () => GENERATED_ID });

  const saved = await ports.credentials.saveCredential({
    userId: USER,
    passwordHash: "argon2id-hash",
    at: NOW,
  });

  const upsert = body(fake.calls);
  assert.match(upsert.sql, /on conflict \(user_id\) do update/);
  // A reset that left the counter or the lock behind would keep a user one
  // typo from another lockout.
  assert.match(upsert.sql, /failed_attempts = 0/);
  assert.match(upsert.sql, /locked_until = null/);
  assert.deepEqual(upsert.values, [GENERATED_ID, USER, "argon2id-hash", NOW]);
  assert.equal(saved.failedAttempts, 0);
});

test("recordFailedAttempt increments in the database rather than in the caller", async () => {
  const fake = fakePool(() => ({
    rows: [
      {
        user_id: USER,
        password_hash: "argon2id-hash",
        password_changed_at: new Date(NOW),
        failed_attempts: 3,
        locked_until: null,
      },
    ],
  }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const updated = await ports.credentials.recordFailedAttempt(USER, NOW);

  assert.match(body(fake.calls).sql, /failed_attempts = failed_attempts \+ 1/);
  assert.equal(updated.failedAttempts, 3);
});

test("recordFailedAttempt answers a fail-closed record when the row is gone", async () => {
  const fake = fakePool(() => ({ rows: [] }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const updated = await ports.credentials.recordFailedAttempt(USER, NOW);

  // The in-memory adapter synthesizes the same shape; an empty hash can never
  // verify, so a missing row refuses rather than throws.
  assert.deepEqual(updated, {
    userId: USER,
    passwordHash: "",
    passwordChangedAt: NOW,
    failedAttempts: 1,
  });
});

test("clearFailedAttempts clears the lock as well as the counter", async () => {
  const fake = fakePool(() => ({
    rows: [
      {
        user_id: USER,
        password_hash: "argon2id-hash",
        password_changed_at: new Date(NOW),
        failed_attempts: 0,
        locked_until: null,
      },
    ],
  }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const cleared = await ports.credentials.clearFailedAttempts(USER, NOW);

  const update = body(fake.calls);
  assert.match(update.sql, /failed_attempts = 0/);
  assert.match(update.sql, /locked_until = null/);
  assert.equal(cleared.lockedUntil, undefined);
});

// ---------------------------------------------------------------------------
// ChallengePort
// ---------------------------------------------------------------------------

const HMAC_KEY = "deployment-secret";

test("issue supersedes older codes and inserts the keyed hash in one transaction", async () => {
  const fake = fakePool(() => ({ rows: [] }));
  const ports = createPostgresPorts({ pool: fake.pool, nextId: () => GENERATED_ID });

  const issued = await ports.challenges.issue({
    normalizedEmail: "user@example.test",
    purpose: "login",
    now: () => new Date(NOW),
    hmacKey: HMAC_KEY,
    ttlMs: 60_000,
  });

  const all = statements(fake.calls);
  const deleteIndex = all.findIndex((call) => call.sql.includes("delete from email_challenges"));
  const insertIndex = all.findIndex((call) => call.sql.includes("insert into email_challenges"));
  assert.ok(deleteIndex >= 0, "a superseded code must be deleted");
  assert.ok(insertIndex > deleteIndex, "the delete must precede the insert");
  // Both inside one transaction: a reader between the two would see no live code.
  assert.equal(fake.calls[0]?.sql.trim(), "begin");
  assert.equal(fake.calls.at(-1)?.sql.trim(), "commit");

  const insert = all[insertIndex];
  assert.ok(insert !== undefined);
  const storedHash = insert.values?.[4];
  // The row keeps a KEYED hash of the code it just returned, not a plain
  // digest: six digits have only a million possibilities.
  assert.equal(storedHash, otpCodeHmac(issued.code, HMAC_KEY));
  assert.notEqual(storedHash, issued.code);
  assert.deepEqual(insert.values?.slice(0, 4), [GENERATED_ID, null, "user@example.test", "login"]);
  assert.equal(issued.expiresAt, "2026-01-01T00:01:00.000Z");
});

test("consume rejects when no live challenge exists", async () => {
  const fake = fakePool(() => ({ rows: [] }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const outcome = await ports.challenges.consume({
    normalizedEmail: "user@example.test",
    purpose: "login",
    code: "123456",
    now: () => new Date(NOW),
    hmacKey: HMAC_KEY,
  });

  assert.deepEqual(outcome, { status: "rejected" });
  // Nothing to spend, so nothing is written.
  assert.equal(statements(fake.calls).length, 1);
});

test("consume spends an attempt on a wrong code and never marks the row", async () => {
  const fake = fakePool((sql) =>
    sql.includes("select")
      ? {
          rows: [
            {
              id: GENERATED_ID,
              user_id: USER,
              normalized_email: "user@example.test",
              purpose: "login",
              code_hash: otpCodeHmac("123456", HMAC_KEY),
              expires_at: new Date(LATER),
              consumed_at: null,
              attempt_count: 0,
              created_at: new Date(NOW),
            },
          ],
        }
      : { rows: [] },
  );
  const ports = createPostgresPorts({ pool: fake.pool });

  const outcome = await ports.challenges.consume({
    normalizedEmail: "user@example.test",
    purpose: "login",
    code: "000000",
    now: () => new Date(NOW),
    hmacKey: HMAC_KEY,
  });

  assert.deepEqual(outcome, { status: "rejected" });
  const writes = statements(fake.calls).filter((call) => call.sql.includes("update"));
  assert.equal(writes.length, 1);
  assert.match(writes[0]?.sql ?? "", /attempt_count = attempt_count \+ 1/);
  assert.doesNotMatch(writes[0]?.sql ?? "", /consumed_at/);
});

test("consume verifies a live code and marks it consumed", async () => {
  const fake = fakePool((sql) => {
    if (sql.includes("select")) {
      return {
        rows: [
          {
            id: GENERATED_ID,
            user_id: USER,
            normalized_email: "user@example.test",
            purpose: "login",
            code_hash: otpCodeHmac("123456", HMAC_KEY),
            expires_at: new Date(LATER),
            consumed_at: null,
            attempt_count: 0,
            created_at: new Date(NOW),
          },
        ],
      };
    }
    return { rows: [{ id: GENERATED_ID }], rowCount: 1 };
  });
  const ports = createPostgresPorts({ pool: fake.pool });

  const outcome = await ports.challenges.consume({
    normalizedEmail: "user@example.test",
    purpose: "login",
    code: "123456",
    now: () => new Date(NOW),
    hmacKey: HMAC_KEY,
  });

  assert.deepEqual(outcome, { status: "verified", challengeId: GENERATED_ID });
  const spend = statements(fake.calls).find((call) => call.sql.includes("update"));
  assert.ok(spend !== undefined);
  assert.match(spend.sql, /consumed_at is null/);
  assert.deepEqual(spend.values, [GENERATED_ID, NOW]);
});

test("consume rejects when a concurrent verification spends the code first", async () => {
  const fake = fakePool((sql) => {
    if (sql.includes("select")) {
      return {
        rows: [
          {
            id: GENERATED_ID,
            user_id: USER,
            normalized_email: "user@example.test",
            purpose: "login",
            code_hash: otpCodeHmac("123456", HMAC_KEY),
            expires_at: new Date(LATER),
            consumed_at: null,
            attempt_count: 0,
            created_at: new Date(NOW),
          },
        ],
      };
    }
    // The guarded update matched nothing: someone else got there first.
    return { rows: [], rowCount: 0 };
  });
  const ports = createPostgresPorts({ pool: fake.pool });

  const outcome = await ports.challenges.consume({
    normalizedEmail: "user@example.test",
    purpose: "login",
    code: "123456",
    now: () => new Date(NOW),
    hmacKey: HMAC_KEY,
  });

  assert.deepEqual(outcome, { status: "rejected" });
});

test("consume rejects an expired code even when it matches", async () => {
  const fake = fakePool(() => ({
    rows: [
      {
        id: GENERATED_ID,
        user_id: USER,
        normalized_email: "user@example.test",
        purpose: "login",
        code_hash: otpCodeHmac("123456", HMAC_KEY),
        expires_at: new Date(NOW),
        consumed_at: null,
        attempt_count: 0,
        created_at: new Date(NOW),
      },
    ],
  }));
  const ports = createPostgresPorts({ pool: fake.pool });

  const outcome = await ports.challenges.consume({
    normalizedEmail: "user@example.test",
    purpose: "login",
    code: "123456",
    now: () => new Date(NOW),
    hmacKey: HMAC_KEY,
  });

  assert.deepEqual(outcome, { status: "rejected" });
  assert.equal(
    statements(fake.calls).filter((call) => call.sql.includes("update")).length,
    0,
    "an expired code must not be marked consumed",
  );
});

test("invalidateAll deletes every challenge for the address", async () => {
  const fake = fakePool(() => ({ rows: [] }));
  const ports = createPostgresPorts({ pool: fake.pool });

  await ports.challenges.invalidateAll("user@example.test");

  const call = body(fake.calls);
  assert.match(call.sql, /delete from email_challenges where normalized_email = \$1/);
  // No purpose predicate: a reset must kill a login, step-up and verification
  // code alike.
  assert.deepEqual(call.values, ["user@example.test"]);
});

// ---------------------------------------------------------------------------
// Composition
// ---------------------------------------------------------------------------

test("one entry point exposes every port, sharing one pool", async () => {
  const ports: PostgresPorts = portsWith(() => ({ rows: [] }));

  assert.deepEqual(Object.keys(ports).sort(), [
    "accounts",
    "activity",
    "audit",
    "challenges",
    "collaboration",
    "commentPorts",
    "comments",
    "credentials",
    "devices",
    "invitations",
    "laneEvents",
    "lanes",
    "membershipWrites",
    "memberships",
    "memory",
    // I7: the message plane's port is part of the one composition, so a new
    // store cannot be wired to a different pool than the rest of the surface.
    "messages",
    "notifications",
    "plan",
    "presence",
    "presencePorts",
    "repositoryLinks",
    "sessions",
    "snapshots",
    "workspaces",
  ]);
});

test("the collaboration group is the same instances, not a second set", async () => {
  // The composite exists so a caller cannot wire the server to a different
  // `memberships` or `audit` than the rest of the surface uses. Two instances
  // over one pool would still read the same rows, which is exactly why an
  // identity assertion is the only way this stays true: a duplicated audit port
  // would take its own id sequence and nothing would fail.
  const ports: PostgresPorts = portsWith(() => ({ rows: [] }));

  assert.equal(ports.collaboration.sessions, ports.sessions);
  assert.equal(ports.collaboration.lanes, ports.lanes);
  assert.equal(ports.collaboration.plan, ports.plan);
  assert.equal(ports.collaboration.activity, ports.activity);
  assert.equal(ports.collaboration.memberships, ports.memberships);
  assert.equal(ports.collaboration.audit, ports.audit);

  // The comment group is the same instances too, including the two ports it
  // borrows from other groups: a second `repositoryLinks` would read the same
  // rows through a different pool, and nothing would fail.
  assert.equal(ports.commentPorts.comments, ports.comments);
  assert.equal(ports.commentPorts.sessions, ports.sessions);
  assert.equal(ports.commentPorts.memberships, ports.memberships);
  assert.equal(ports.commentPorts.plan, ports.plan);
  assert.equal(ports.commentPorts.activity, ports.activity);
  assert.equal(ports.commentPorts.repositoryLinks, ports.repositoryLinks);

  // And the presence group, for the same reason.
  assert.equal(ports.presencePorts.presence, ports.presence);
  assert.equal(ports.presencePorts.sessions, ports.sessions);
  assert.equal(ports.presencePorts.memberships, ports.memberships);
});

// ---------------------------------------------------------------------------
// SnapshotPort
// ---------------------------------------------------------------------------

test("the Postgres port group carries the snapshot port", () => {
  const ports = createPostgresPorts({ pool: new Pool({ connectionString: "postgres://unused" }) });
  assert.equal(typeof ports.snapshots.publish, "function");
  assert.equal(typeof ports.snapshots.review, "function");
  assert.equal(typeof ports.snapshots.recordApply, "function");
  assert.equal(typeof ports.snapshots.list, "function");
  assert.equal(typeof ports.snapshots.find, "function");
});
