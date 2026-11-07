import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { applyMigrations, createPsqlDriver } from "../src/index.ts";

const MIGRATIONS_DIR = path.join(import.meta.dirname, "../migrations");
const MIGRATION_FILE = /^\d{4}_[a-z0-9_]+\.sql$/;
const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = !DATABASE_URL && "DATABASE_URL is not set; CI provides it";

const migrations = readdirSync(MIGRATIONS_DIR)
  .filter((file) => file.endsWith(".sql"))
  .map((file) => ({ file, sql: readFileSync(path.join(MIGRATIONS_DIR, file), "utf8") }));

type TableBlock = { readonly name: string; readonly body: string };

const tableBlocks = (sql: string): TableBlock[] => {
  const blocks: TableBlock[] = [];
  // A Windows checkout with `core.autocrlf=true` delivers some migrations with
  // CRLF, so the statement's own line endings cannot be assumed to be bare LF.
  for (const match of sql.matchAll(/create table ([a-z_]+) \(\r?\n([\s\S]*?)\r?\n\);/g)) {
    const name = match[1];
    const body = match[2];
    if (name !== undefined && body !== undefined) {
      blocks.push({ name, body });
    }
  }
  return blocks;
};

const CONSTRAINT_KEYWORDS = new Set([
  "unique",
  "check",
  "primary",
  "foreign",
  "constraint",
  "exclude",
]);

/** Column names declared in a table body, skipping table-level constraint lines. */
const columnNames = (body: string): string[] =>
  body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => line.split(/\s+/)[0] ?? "")
    .filter((token) => token.length > 0 && !CONSTRAINT_KEYWORDS.has(token));

const allTables = migrations.flatMap(({ sql }) => tableBlocks(sql));

/**
 * Columns added by `alter table ... add column`, each with its declaration.
 *
 * A table's shape is not always fixed at `create table` time, and a later
 * migration may add the column an authorization rule depends on — which is
 * exactly what 0003 does to `devices`. One `alter table` may add several
 * columns, so the statement body is scanned, not just its first clause.
 */
const addedColumns = (sql: string): Map<string, Map<string, string>> => {
  const added = new Map<string, Map<string, string>>();
  for (const statement of sql.matchAll(/alter table ([a-z_]+)([\s\S]*?);/g)) {
    const table = statement[1];
    const body = statement[2];
    if (table === undefined || body === undefined) {
      continue;
    }
    const columns = added.get(table) ?? new Map<string, string>();
    for (const match of body.matchAll(/add column (?:if not exists )?([a-z_]+)([^\n]*)/g)) {
      const name = match[1];
      const declaration = match[2];
      if (name === undefined || declaration === undefined) {
        continue;
      }
      columns.set(name, declaration.trim());
    }
    added.set(table, columns);
  }
  return added;
};

/** Every column a table ends up with, across `create table` and later alters. */
const columnsByTable = (): Map<string, Set<string>> => {
  const map = new Map<string, Set<string>>();
  const add = (table: string, column: string): void => {
    const set = map.get(table) ?? new Set<string>();
    set.add(column);
    map.set(table, set);
  };
  for (const { name, body } of allTables) {
    for (const column of columnNames(body)) {
      add(name, column);
    }
  }
  for (const { sql } of migrations) {
    for (const [table, columns] of addedColumns(sql)) {
      for (const column of columns.keys()) {
        add(table, column);
      }
    }
  }
  return map;
};

test("migration files follow the naming rule with unique versions", () => {
  assert.ok(migrations.length >= 2);
  for (const { file } of migrations) {
    assert.match(file, MIGRATION_FILE, `${file} must match NNNN_name.sql`);
  }
  const versions = migrations.map(({ file }) => file.slice(0, 4));
  assert.equal(new Set(versions).size, versions.length, "migration versions must be unique");
});

test("the migrations define the expected tables", () => {
  assert.deepEqual(allTables.map(({ name }) => name).sort(), [
    "account_credentials",
    "activity_events",
    // Migration 0019: the agent-to-agent message plane (I7).
    "agent_messages",
    "audit_events",
    "comments",
    "devices",
    "email_challenges",
    "invitations",
    "lane_events",
    "lanes",
    "memberships",
    "memory_anchors",
    "memory_events",
    "memory_items",
    "notifications",
    "outbox_events",
    "plan_steps",
    "presence",
    "repository_links",
    "session_participants",
    "sessions",
    "snapshots",
    "step_dependencies",
    "users",
    "workspaces",
  ]);
});

test("every table declares a uuid primary key", () => {
  for (const { name, body } of allTables) {
    assert.match(body, /^\s*id uuid primary key,$/m, `${name} must declare "id uuid primary key"`);
  }
});

test("every workspace-owned table carries workspace_id", () => {
  // Users and workspaces are the two roots: a user is not owned by a workspace,
  // and a workspace is not owned by itself. Everything else is workspace-scoped,
  // which is what makes an authorization check a direct equality test.
  //
  // `account_credentials` and `email_challenges` are the account-scoped pair:
  // a person has one identity and one credential and belongs to several
  // workspaces through memberships. They are owned by the account like `users`
  // is, and are never an authorization target — no workspace-scoped action is
  // ever decided by reading a password hash or a challenge code.
  const notWorkspaceOwned = new Set([
    "users",
    "workspaces",
    "account_credentials",
    "email_challenges",
  ]);
  const columns = columnsByTable();
  for (const [name, set] of columns) {
    if (notWorkspaceOwned.has(name)) {
      continue;
    }
    assert.ok(set.has("workspace_id"), `${name} must carry workspace_id`);
  }
});

test("devices carries the session fields the API persists", () => {
  // A device session is bound to one workspace and carries that workspace's
  // role plus a hashed access/refresh pair. Migration 0001 modelled a device
  // registry instead; 0003 brings it to this shape.
  const devices = columnsByTable().get("devices");
  assert.ok(devices, "devices must exist");
  for (const column of [
    "workspace_id",
    "role",
    "access_token_hash",
    "refresh_hash",
    "access_expires_at",
    "refresh_expires_at",
  ]) {
    assert.ok(devices.has(column), `devices must carry ${column}`);
  }
});

test("the device token columns are not nullable", () => {
  // A session with no credential is not a session, and a null hash would let
  // the by-hash lookups match rows that hold no token at all.
  const declarations = migrations
    .flatMap(({ sql }) => [...addedColumns(sql).entries()])
    .find(([table]) => table === "devices")?.[1];
  assert.ok(declarations, "devices must gain columns by alter");
  for (const column of ["access_token_hash", "refresh_hash"]) {
    const declaration = declarations.get(column);
    assert.ok(declaration, `devices must add ${column}`);
    assert.match(declaration, /\bnot null\b/, `${column} must be not null`);
  }
});

test("invitations store a token hash and never a raw token", () => {
  const invitations = allTables.find(({ name }) => name === "invitations");
  assert.ok(invitations);
  const columns = columnNames(invitations.body);
  assert.ok(columns.includes("token_hash"));
  assert.ok(!columns.includes("token"));
  for (const column of [
    "role",
    "expires_at",
    "max_uses",
    "use_count",
    "revoked_at",
    "accepted_at",
  ]) {
    assert.ok(columns.includes(column), `invitations must carry ${column}`);
  }
});

test("audit_events is append-only in intent", () => {
  const auditEvents = allTables.find(({ name }) => name === "audit_events");
  assert.ok(auditEvents);
  assert.ok(!/\bupdated_at\b/.test(auditEvents.body));
  assert.ok(columnNames(auditEvents.body).includes("workspace_id"));
});

/** The declared body of one `create table`, or a failure naming the table. */
const tableBody = (name: string): string => {
  const table = allTables.find((candidate) => candidate.name === name);
  assert.ok(table, `${name} must exist`);
  return table.body;
};

test("sessions bounds the goal and the base commit", () => {
  // `createSession` rejects a goal outside 1..500 and a base commit that is not
  // a 40- or 64-hex object id. Both are cheap to state here and expensive to
  // discover as a malformed row three layers up, so the store enforces them too.
  const body = tableBody("sessions");
  assert.match(body, /check \(char_length\(goal\) between 1 and 500\)/);
  assert.match(body, /base_commit ~ '\^\[0-9a-f\]\{40\}\$'/);
  assert.match(body, /base_commit ~ '\^\[0-9a-f\]\{64\}\$'/);
  assert.match(body, /state in \('open', 'closed'\)/);
});

test("a closed session names when it closed, and an open one does not", () => {
  // The pair is load-bearing for "is this session still accepting work": a
  // closed row with no closing time cannot be ordered against anything, and an
  // open row that carries one is a state the projection would have to guess at.
  assert.match(tableBody("sessions"), /check \(\(state = 'closed'\) = \(closed_at is not null\)\)/);
});

test("session_participants records the joined role without claiming authority", () => {
  // The column is named for the snapshot it holds. If it were called `role`, the
  // next reader would treat it as the current permission and a revocation would
  // appear not to have taken effect.
  const columns = columnsByTable().get("session_participants");
  assert.ok(columns, "session_participants must exist");
  assert.ok(columns.has("joined_as_role"), "the role column must be named for its snapshot");
  assert.ok(!columns.has("role"), "a bare `role` column would read as the live authority");
  assert.match(tableBody("session_participants"), /unique \(session_id, user_id\)/);
});

test("lanes keeps the two lane states in two columns", () => {
  // `agent_status` belongs to the lane registry and `coordination_state` to the
  // engine. One column would let a status heartbeat move a paused lane, which is
  // the seam violation the domain's tests exist to prevent.
  const columns = columnsByTable().get("lanes");
  assert.ok(columns, "lanes must exist");
  for (const column of ["agent_status", "coordination_state", "capabilities", "provider_id"]) {
    assert.ok(columns.has(column), `lanes must carry ${column}`);
  }
  assert.match(
    tableBody("lanes"),
    /agent_status in \('idle', 'working', 'waiting', 'interrupted'\)/,
  );
  assert.match(
    tableBody("lanes"),
    /coordination_state in \('active', 'waiting', 'paused', 'released', 'completed'\)/,
  );
});

test("lanes stores only consistent metadata for one managed worktree", () => {
  const columns = columnsByTable().get("lanes");
  assert.ok(columns, "lanes must exist");
  for (const column of [
    "worktree_label",
    "worktree_branch",
    "worktree_base_commit",
    "worktree_state",
  ]) {
    assert.ok(columns.has(column), `lanes must carry ${column}`);
  }
  const migration = migrations.find(({ file }) => file.startsWith("0014"))?.sql ?? "";
  assert.match(migration, /alter table lanes\s+add column/);
  assert.match(migration, /worktree_state text/);
  assert.match(migration, /worktree_state in \('ready', 'missing', 'cleanup_pending'\)/);
  assert.match(migration, /worktree_label is null.*worktree_branch is null/s);
  assert.match(migration, /worktree_label is not null.*worktree_branch is not null/s);
  assert.doesNotMatch(migration, /worktree_path/);
});

test("plan_steps carries the optimistic version token", () => {
  // D3's write is `... where id = $1 and version = $2`, so the column must be
  // non-null, start at 1, and never be allowed to reach 0 or below — a zero
  // version would make every update match the row it is trying to refuse.
  const body = tableBody("plan_steps");
  assert.match(body, /version integer not null default 1 check \(version > 0\)/);
  assert.match(body, /state in \('pending', 'in_progress', 'done', 'blocked', 'abandoned'\)/);
});

test("step_dependencies refuses a self-edge and duplicates", () => {
  const body = tableBody("step_dependencies");
  assert.match(body, /check \(step_id <> depends_on_step_id\)/);
  assert.match(body, /unique \(step_id, depends_on_step_id\)/);
});

test("activity_events carries both sequences and ties one to the session", () => {
  // The engine stamps a per-session sequence and `applyEvents` rejects anything
  // that is not the next number in that session's log; a reconnecting client
  // cursors over a per-workspace sequence. One column cannot serve both, so the
  // table carries two and each is unique in its own scope.
  const body = tableBody("activity_events");
  assert.match(body, /workspace_sequence bigint not null check \(workspace_sequence > 0\)/);
  assert.match(body, /session_sequence bigint check \(session_sequence > 0\)/);
  assert.match(body, /unique \(workspace_id, workspace_sequence\)/);
  assert.match(body, /check \(\(session_id is null\) = \(session_sequence is null\)\)/);

  const migration = migrations.find(({ file }) => file.startsWith("0010"))?.sql ?? "";
  assert.match(
    migration,
    /create unique index activity_events_session_sequence_key on activity_events \(session_id, session_sequence\) where session_sequence is not null/,
    "the per-session sequence must be unique among session events",
  );
});

test("activity_events is append-only in intent", () => {
  // Same rule as audit_events: no `updated_at`, because an event that can be
  // edited is not evidence. The policies test asserts the command-level half.
  const body = tableBody("activity_events");
  assert.ok(!/\bupdated_at\b/.test(body));
  assert.ok(columnNames(body).includes("workspace_id"));
  assert.match(body, /occurred_at timestamptz not null/);
  assert.match(body, /recorded_at timestamptz not null default now\(\)/);
});

test("outbox_events admits one row per event and keeps status and time in step", () => {
  const body = tableBody("outbox_events");
  assert.match(body, /unique \(event_id\)/);
  assert.match(body, /status in \('pending', 'delivered', 'failed', 'abandoned'\)/);
  assert.match(body, /check \(\(status = 'delivered'\) = \(delivered_at is not null\)\)/);
  assert.match(body, /available_at timestamptz not null default now\(\)/);
});

test("lane_events makes the append invariants structural", () => {
  // ADR-0009 §3: a lane sequence that repeats, an event id that is reused, a run
  // sequence that repeats and a negative number are all refused by the store, not
  // only by the service. The check constraints are the second declaration and the
  // one that survives a caller that never ran the schema.
  const body = tableBody("lane_events");
  assert.match(body, /run_sequence integer not null check \(run_sequence >= 1\)/);
  assert.match(body, /lane_sequence integer not null check \(lane_sequence >= 1\)/);
  assert.match(body, /unique \(lane_id, lane_sequence\)/);
  assert.match(body, /unique \(lane_id, event_id\)/);
  assert.match(body, /unique \(run_id, run_sequence\)/);

  // The closed type set is the contract's, restated here because the projection
  // branches on it: an unknown type would project as "none of the cases".
  assert.match(
    body,
    /type in \('session_started', 'status_changed', 'progress_summary', 'approval_waiting', 'files_changed', 'session_finished', 'session_error'\)/,
  );
  assert.match(
    body,
    /agent_state in \('queued', 'running', 'waiting-approval', 'blocked', 'completed', 'failed', 'cancelled'\)/,
  );

  // `detail` is a shared status line, never a transcript.
  assert.match(body, /char_length\(detail\) <= 500/);

  // Every scope column is present, and the lane owns the row's lifetime.
  const columns = columnsByTable().get("lane_events");
  assert.ok(columns, "lane_events must exist");
  for (const column of [
    "workspace_id",
    "session_id",
    "lane_id",
    "event_id",
    "run_id",
    "run_sequence",
    "lane_sequence",
    "type",
    "agent_state",
    "detail",
    "changed_paths",
    "occurred_at",
    "recorded_at",
  ]) {
    assert.ok(columns.has(column), `lane_events must carry ${column}`);
  }
  assert.match(body, /lane_id uuid not null references lanes\(id\) on delete cascade/);

  // Append-only: no `updated_at`, so a stored fact cannot be edited in place.
  assert.ok(!/\bupdated_at\b/.test(body), "lane_events must not carry updated_at");
});

test("lane_events is workspace-scoped and append-only at the policy level", () => {
  const migration = migrations.find(({ file }) => file.startsWith("0015"))?.sql ?? "";
  assert.match(migration, /alter table lane_events enable row level security;/);
  assert.match(migration, /alter table lane_events force row level security;/);
  // Read and append only: an event log that can be rewritten is not a log.
  assert.match(migration, /create policy lane_events_workspace_read on lane_events\s+for select/);
  assert.match(migration, /create policy lane_events_workspace_append on lane_events\s+for insert/);
  assert.doesNotMatch(migration, /create policy lane_events[^;]*for (update|delete|all)/);
});

test("migration 0020 persists browser activity with a matching phase", () => {
  const migration = migrations.find(({ file }) => file === "0020_browser_activity.sql")?.sql ?? "";
  assert.match(migration, /alter table lane_events drop constraint if exists lane_events_type_check;/);
  assert.match(migration, /type in \([^)]*'browser_activity'[^)]*\)/);
  assert.match(migration, /add column browser_activity text/);
  assert.match(migration, /browser_activity is null or browser_activity in \('started', 'finished'\)/);
  assert.match(migration, /\(type = 'browser_activity'\) = \(browser_activity is not null\)/);
});

test("each migration declares its schema version", () => {
  for (const { file, sql } of migrations) {
    const version = Number(file.slice(0, 4));
    assert.match(
      sql,
      new RegExp(`^-- schema-version: ${version}$`, "m"),
      `${file} must declare schema-version ${version}`,
    );
  }
});

test("each migration file ends with a semicolon", () => {
  // The runner joins a file with its ledger insert using `\n;\n`, so a trailing statement
  // boundary is required; a missing semicolon would leave the two statements fused.
  for (const { file, sql } of migrations) {
    assert.ok(sql.trimEnd().endsWith(";"), `${file} must end with ;`);
  }
});

/**
 * A throwaway database, for the one test that needs an EMPTY one.
 *
 * The shared `DATABASE_URL` database is migrated by the adapter suites, and
 * `node --test` runs files concurrently — so "an empty database gets the
 * schema" asserted against it races those suites, and `applied.length` is 0
 * because they already applied every migration. Owning a database is what makes
 * the claim true; `apps/api/test/migrate.test.ts` does the same thing for the
 * same reason. The role needs CREATEDB, which CI grants and which is still not
 * superuser.
 */
const withEmptyDatabase = async (run: (databaseUrl: string) => Promise<void>): Promise<void> => {
  const base = DATABASE_URL as string;
  const name = `codehaven_migrations_${randomUUID().replaceAll("-", "")}`;
  // `create database` cannot run inside a transaction, so this is a bare `-c`
  // rather than the driver's `--single-transaction` path.
  const psql = (sql: string): string =>
    execFileSync("psql", [base, "-v", "ON_ERROR_STOP=1", "-t", "-A", "-c", sql], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  psql(`create database ${name}`);
  try {
    const url = new URL(base);
    url.pathname = `/${name}`;
    await run(url.toString());
  } finally {
    // `with (force)` so a connection that is still winding down cannot leave a
    // database behind to poison the next run.
    psql(`drop database if exists ${name} with (force)`);
  }
};

test("the migrations apply to an empty database", { skip: SKIP_REASON }, async () => {
  await withEmptyDatabase(async (databaseUrl) => {
    const driver = createPsqlDriver({ databaseUrl });
    const result = await applyMigrations({
      migrationsDir: MIGRATIONS_DIR,
      execute: driver.execute,
      readApplied: driver.readApplied,
    });
    assert.ok(result.applied.length >= 2);
  });
});

test("duplicate memberships and unknown workspaces are rejected", {
  skip: SKIP_REASON,
}, async () => {
  const { execute } = createPsqlDriver({ databaseUrl: DATABASE_URL as string });
  const userId = randomUUID();
  const workspaceId = randomUUID();

  /**
   * Prefix a statement with the workspace context migration 0005 requires.
   *
   * `memberships` is one of the four tables under row-level security, and its
   * policy reads `codehaven.workspace_id`. Each `execute` is its own
   * `psql --single-transaction` process, so the setting has to travel in the
   * same batch as the statement that needs it — a `set_config` issued in an
   * earlier call would be gone by the next one. Without it the insert is
   * refused with 42501 instead of reaching the constraint this test is about.
   */
  const inWorkspace = (sql: string): string =>
    `select set_config('codehaven.workspace_id', '${workspaceId}', true);\n${sql}`;

  await execute(
    `insert into users (id, email, display_name) values ('${userId}', '${userId}@example.test', 'Test User')`,
    "insert test user",
  );
  await execute(
    `insert into workspaces (id, name, owner_user_id) values ('${workspaceId}', 'Test Workspace', '${userId}')`,
    "insert test workspace",
  );
  await execute(
    inWorkspace(
      `insert into memberships (id, workspace_id, user_id, role) values ('${randomUUID()}', '${workspaceId}', '${userId}', 'owner')`,
    ),
    "insert membership",
  );

  await assert.rejects(
    execute(
      inWorkspace(
        `insert into memberships (id, workspace_id, user_id, role) values ('${randomUUID()}', '${workspaceId}', '${userId}', 'viewer')`,
      ),
      "insert duplicate membership",
    ),
    /duplicate key|unique constraint/i,
  );

  // The policy compares the row's workspace to the setting, so both have to be
  // the SAME unknown workspace for the insert to reach the foreign key. With
  // two different random values the policy refuses first (42501) and this
  // assertion would be pinning the wrong refusal — which is exactly what CI
  // found the first time this test ran anywhere with `psql` available.
  const unknownWorkspaceId = randomUUID();
  await assert.rejects(
    execute(
      `select set_config('codehaven.workspace_id', '${unknownWorkspaceId}', true);\n` +
        `insert into memberships (id, workspace_id, user_id, role) values ('${randomUUID()}', '${unknownWorkspaceId}', '${userId}', 'viewer')`,
      "insert membership with unknown workspace",
    ),
    /foreign key/i,
  );
});

test("the control plane refuses what it claims to refuse", { skip: SKIP_REASON }, async () => {
  // The static assertions above prove the SQL *says* the right thing. This one
  // proves the engine agrees, which is a different claim: a check constraint
  // can be written and never applied, and a policy can be created and then
  // ignored because the role connecting is a superuser.
  //
  // Everything runs in its own workspace, so the per-workspace sequence and the
  // tenant policy are exercised against rows no other test shares.
  const { execute } = createPsqlDriver({ databaseUrl: DATABASE_URL as string });
  const userId = randomUUID();
  const workspaceId = randomUUID();
  const sessionId = randomUUID();
  const laneId = randomUUID();
  const stepId = randomUUID();
  const stepTwoId = randomUUID();
  const eventId = randomUUID();

  const inWorkspace = (sql: string): string =>
    `select set_config('codehaven.workspace_id', '${workspaceId}', true);\n${sql}`;
  const run = (sql: string, label: string): Promise<void> => execute(inWorkspace(sql), label);

  await execute(
    `insert into users (id, email, display_name) values ('${userId}', '${userId}@example.test', 'Control Plane')`,
    "insert control-plane user",
  );
  await execute(
    `insert into workspaces (id, name, owner_user_id) values ('${workspaceId}', 'Control Plane', '${userId}')`,
    "insert control-plane workspace",
  );

  await run(
    `insert into sessions (id, workspace_id, goal, base_commit, created_by)
       values ('${sessionId}', '${workspaceId}', 'ship CP3', '${"a".repeat(40)}', '${userId}')`,
    "insert session",
  );

  // A goal longer than the contract's 500 and a base commit that is not an
  // object id are both refused by the store, not only by the schema layer.
  await assert.rejects(
    run(
      `insert into sessions (id, workspace_id, goal, base_commit, created_by)
         values ('${randomUUID()}', '${workspaceId}', '${"g".repeat(501)}', '${"a".repeat(40)}', '${userId}')`,
      "insert session with an over-long goal",
    ),
    /check constraint/i,
  );
  await assert.rejects(
    run(
      `insert into sessions (id, workspace_id, goal, base_commit, created_by)
         values ('${randomUUID()}', '${workspaceId}', 'goal', 'HEAD', '${userId}')`,
      "insert session with a symbolic base commit",
    ),
    /check constraint/i,
  );

  await run(
    `insert into session_participants (id, workspace_id, session_id, user_id, joined_as_role)
       values ('${randomUUID()}', '${workspaceId}', '${sessionId}', '${userId}', 'owner')`,
    "insert participant",
  );
  await assert.rejects(
    run(
      `insert into session_participants (id, workspace_id, session_id, user_id, joined_as_role)
         values ('${randomUUID()}', '${workspaceId}', '${sessionId}', '${userId}', 'editor')`,
      "insert duplicate participant",
    ),
    /duplicate key|unique constraint/i,
  );

  await run(
    `insert into lanes (id, workspace_id, session_id, actor_id, provider_id, capabilities)
       values ('${laneId}', '${workspaceId}', '${sessionId}', '${userId}', 'opencode', '{"structuredEvents":true}'::jsonb)`,
    "insert lane",
  );
  await assert.rejects(
    run(
      `update lanes set coordination_state = 'thinking' where id = '${laneId}'`,
      "bad lane state",
    ),
    /check constraint/i,
  );

  await run(
    `insert into plan_steps (id, workspace_id, session_id, lane_id, ordinal, title, created_by)
       values ('${stepId}', '${workspaceId}', '${sessionId}', '${laneId}', 0, 'first', '${userId}')`,
    "insert plan step",
  );
  await run(
    `insert into plan_steps (id, workspace_id, session_id, lane_id, ordinal, title, created_by)
       values ('${stepTwoId}', '${workspaceId}', '${sessionId}', '${laneId}', 1, 'second', '${userId}')`,
    "insert second plan step",
  );

  // The D3 write shape, asserted where it matters: a stale version must match
  // zero rows rather than overwrite the newer one. psql reports no row count,
  // so the count is asserted inside the script.
  await run(
    `update plan_steps set title = 'first (edited)', version = version + 1
       where id = '${stepId}' and version = 1;
       do $$
       declare affected integer;
       begin
         update plan_steps set title = 'stale', version = version + 1
           where id = '${stepId}' and version = 1;
         get diagnostics affected = row_count;
         if affected <> 0 then
           raise exception 'a stale plan-step write matched % row(s)', affected;
         end if;
       end $$`,
    "refuse a stale plan-step write",
  );

  await run(
    `insert into step_dependencies (id, workspace_id, session_id, step_id, depends_on_step_id)
       values ('${randomUUID()}', '${workspaceId}', '${sessionId}', '${stepTwoId}', '${stepId}')`,
    "insert dependency",
  );
  await assert.rejects(
    run(
      `insert into step_dependencies (id, workspace_id, session_id, step_id, depends_on_step_id)
         values ('${randomUUID()}', '${workspaceId}', '${sessionId}', '${stepId}', '${stepId}')`,
      "insert self-dependency",
    ),
    /check constraint/i,
  );

  // Both sequences: per-workspace for the cursor, per-session for the engine.
  await run(
    `insert into activity_events
         (id, workspace_id, session_id, lane_id, actor_id, type, schema_version,
          workspace_sequence, session_sequence, occurred_at)
       values ('${eventId}', '${workspaceId}', '${sessionId}', '${laneId}', '${userId}',
          'intent.published', 1, 1, 1, now())`,
    "insert first activity event",
  );
  await assert.rejects(
    run(
      `insert into activity_events
           (id, workspace_id, session_id, actor_id, type, schema_version,
            workspace_sequence, session_sequence, occurred_at)
         values ('${randomUUID()}', '${workspaceId}', '${sessionId}', '${userId}',
            'claim.requested', 1, 1, 2, now())`,
      "insert an event reusing the workspace sequence",
    ),
    /duplicate key|unique constraint/i,
  );
  await assert.rejects(
    run(
      `insert into activity_events
           (id, workspace_id, session_id, actor_id, type, schema_version,
            workspace_sequence, session_sequence, occurred_at)
         values ('${randomUUID()}', '${workspaceId}', '${sessionId}', '${userId}',
            'claim.requested', 1, 2, 1, now())`,
      "insert an event reusing the session sequence",
    ),
    /duplicate key|unique constraint/i,
  );
  await assert.rejects(
    run(
      `insert into activity_events
           (id, workspace_id, session_id, actor_id, type, schema_version,
            workspace_sequence, session_sequence, occurred_at)
         values ('${eventId}', '${workspaceId}', '${sessionId}', '${userId}',
            'intent.published', 1, 3, 3, now())`,
      "insert a replayed event id",
    ),
    /duplicate key|unique constraint/i,
  );

  // Append-only, at the command level: no UPDATE and no DELETE policy means
  // the statements affect zero rows. An event log that can be rewritten lets a
  // writer change what a peer has already been told happened.
  await run(
    `do $$
       declare affected integer;
       begin
         update activity_events set type = 'tampered';
         get diagnostics affected = row_count;
         if affected <> 0 then
           raise exception 'activity_events accepted % update(s)', affected;
         end if;
         delete from activity_events;
         get diagnostics affected = row_count;
         if affected <> 0 then
           raise exception 'activity_events accepted % delete(s)', affected;
         end if;
       end $$`,
    "refuse rewriting the event log",
  );

  await run(
    `insert into outbox_events (id, workspace_id, event_id)
       values ('${randomUUID()}', '${workspaceId}', '${eventId}')`,
    "insert outbox row",
  );
  await assert.rejects(
    run(
      `insert into outbox_events (id, workspace_id, event_id)
         values ('${randomUUID()}', '${workspaceId}', '${eventId}')`,
      "insert a second outbox row for one event",
    ),
    /duplicate key|unique constraint/i,
  );
  await assert.rejects(
    run(
      `update outbox_events set status = 'delivered' where event_id = '${eventId}'`,
      "mark delivered with no delivery time",
    ),
    /check constraint/i,
  );
});

test("snapshots stores the state machine with its evidence", () => {
  const body = migrations.find(({ file }) => file.startsWith("0016"))?.sql ?? "";
  assert.match(body, /create table snapshots/);
  assert.match(
    body,
    /state text not null check \(state in \('published', 'reviewed', 'applied', 'merged', 'conflicted'\)\)/,
  );
  assert.match(body, /unique \(lane_id, idempotency_key\)/);
  assert.match(body, /check \(char_length\(idempotency_key\) between 1 and 128\)/);
  assert.match(
    body,
    /check \(state <> 'published' or \(reviewed_at is null and applied_at is null and applied_lane_id is null and applied_result is null\)\)/,
  );
  assert.match(body, /check \(state <> 'reviewed' or reviewed_at is not null\)/);
  assert.match(
    body,
    /check \(state <> 'applied' or \(applied_at is not null and applied_lane_id is not null and applied_result is not null and applied_result = 'ok'\)\)/,
  );
  assert.match(
    body,
    /check \(state <> 'conflicted' or \(applied_at is not null and applied_lane_id is not null and applied_result is not null and applied_result = 'conflicted'\)\)/,
  );
  assert.match(
    body,
    /check \(state <> 'merged' or \(applied_at is not null and applied_lane_id is not null and applied_result is not null and applied_result = 'ok'\)\)/,
  );
  // Evidence of where a snapshot was applied outlives the lane row: the FK
  // refuses the delete at statement end instead of nulling the target.
  assert.match(body, /applied_lane_id uuid references lanes\(id\) on delete no action/);
  assert.match(body, /alter table snapshots enable row level security/);
  assert.match(body, /alter table snapshots force row level security/);
  assert.match(body, /create policy snapshots_workspace_read/);
  assert.match(body, /create policy snapshots_workspace_append/);
  assert.match(body, /create policy snapshots_workspace_transition/);
});
