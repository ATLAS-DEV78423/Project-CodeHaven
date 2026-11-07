import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createPsqlDriver } from "../src/index.ts";

const MIGRATIONS_DIR = path.join(import.meta.dirname, "../migrations");
const POLICY_FILE = "0005_row_level_security.sql";
const MIGRATION_FILE = /^\d{4}_[a-z0-9_]+\.sql$/;
const DATABASE_URL = process.env.DATABASE_URL;

const policySql = readFileSync(path.join(MIGRATIONS_DIR, POLICY_FILE), "utf8");

/**
 * The migration with its comment lines dropped and its whitespace collapsed.
 *
 * Every structural assertion reads this, not the raw file, so a sentence in the
 * rationale block can never satisfy a check that a statement must satisfy.
 */
const statements = policySql
  .split("\n")
  .filter((line) => !line.trimStart().startsWith("--"))
  .join("\n")
  .replace(/\s+/g, " ");

const TABLES_WITH_POLICIES = [
  "memberships",
  "invitations",
  "audit_events",
  "repository_links",
  // Migration 0010: the durable control plane. All seven are workspace-scoped,
  // so each takes the ordinary tenant boundary — none needs a pre-membership
  // exemption, and the exemption list below is unchanged on purpose.
  "sessions",
  "session_participants",
  "lanes",
  "plan_steps",
  "step_dependencies",
  "activity_events",
  "outbox_events",
  // Migration 0011: comments. Workspace-scoped like the rest, and mutable (a
  // resolution is an update), so it takes the ordinary tenant boundary.
  "comments",
  // Migration 0012: presence. One row per (workspace, user, session) that a
  // heartbeat upserts, so every command touches the same row.
  "presence",
  // Migration 0013: memory. Workspace-scoped like the rest, so the ordinary
  // tenant boundary applies and the exemption list is unchanged. `memory_events`
  // is append-only and carries a read policy and an append policy rather than
  // one for every command — a rewritten log is not a log.
  "memory_events",
  "memory_items",
  "memory_anchors",
  // Migration 0015: the durable lane log (ADR-0009). Workspace-scoped, and
  // append-only in the same shape as `memory_events`: a read policy and an
  // append policy, no update or delete policy.
  "lane_events",
  // Migration 0016: published snapshots (CP6.7). Workspace-scoped, and the one
  // table here that carries an UPDATE policy: a state transition is the only
  // update the adapter issues, so the policy repeats the tenant predicate in
  // `with check` rather than leaving the command unpoliced.
  "snapshots",
  // Migration 0018: notifications. The table is workspace-scoped for the
  // append (the drain writes inside the workspace whose queue it is) but a
  // notification is addressed to one person, so two of its three policies read
  // `codehaven.user_id` and are registered as exemptions below.
  "notifications",
  // Migration 0019: the agent message plane (I7). Workspace-scoped under forced
  // RLS, one policy per command: read, append and the receipt's forward-only
  // update. There is deliberately no delete policy — a message is a record.
  "agent_messages",
];

/**
 * Tables that must never carry a policy, with the reason the migration records.
 *
 * The authentication path is the load-bearing entry: sign-in resolves a device,
 * an account, and a credential before any workspace exists, so a
 * `codehaven.workspace_id` policy there would return no rows and lock everyone
 * out. `workspaces` is excluded because gating it recurses through
 * `memberships`. A future edit that adds a policy to any of these is a silent
 * sign-in outage, which is why the exclusion is asserted rather than assumed.
 */
const TABLES_WITHOUT_POLICIES = [
  "users",
  "devices",
  "account_credentials",
  "email_challenges",
  "workspaces",
];

type Policy = {
  readonly name: string;
  readonly table: string;
  readonly command: string;
  readonly body: string;
};

/**
 * Every migration, in the order the runner applies them, with comments dropped.
 *
 * Order matters: a later migration may DROP and RECREATE a policy, so the
 * effective schema is the result of replaying the files rather than the union
 * of their text. Migration 0008 does exactly that — it replaces the uuid casts
 * in 0005's and 0007's policies with a null-safe form — so a check that read
 * each file independently would go on asserting the pre-0008 predicate forever
 * and would keep passing while the deployed schema said something else.
 */
const migrationFiles = readdirSync(MIGRATIONS_DIR)
  .filter((file) => file.endsWith(".sql"))
  .sort()
  .map((file) => ({
    file,
    text: readFileSync(path.join(MIGRATIONS_DIR, file), "utf8")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n")
      .replace(/\s+/g, " "),
  }));

/**
 * Every migration's statements, concatenated in version order.
 *
 * The RLS switches are not all in 0005: 0010 turns them on for the seven
 * control-plane tables. A check that read only the policy file would pass for
 * four tables and fail for seven that are perfectly correct.
 */
const allStatements = migrationFiles.map(({ text }) => text).join("\n");

const CREATE_POLICY = /create policy ([a-z_]+) on ([a-z_]+)([^;]*);/g;

const DROP_POLICY = /drop policy ([a-z_]+) on ([a-z_]+);/g;

const toPolicy = (match: RegExpMatchArray): Policy => {
  const body = match[3] ?? "";
  return {
    name: match[1] ?? "",
    table: match[2] ?? "",
    command: /^\s*for ([a-z]+)/.exec(body)?.[1] ?? "",
    body,
  };
};

/**
 * The policies that exist once every migration has run.
 *
 * `create` defines or replaces a policy by name; `drop` removes it. Replaying
 * in version order is what makes "the effective predicate" answerable, and it
 * is why a drop-then-recreate migration cannot leave a stale assertion behind.
 */
const allPolicies: Policy[] = (() => {
  const byName = new Map<string, Policy>();
  for (const { text } of migrationFiles) {
    const steps: { at: number; run: () => void }[] = [];
    for (const match of text.matchAll(CREATE_POLICY)) {
      const policy = toPolicy(match);
      steps.push({ at: match.index ?? 0, run: () => byName.set(policy.name, policy) });
    }
    for (const match of text.matchAll(DROP_POLICY)) {
      const name = match[1] ?? "";
      steps.push({ at: match.index ?? 0, run: () => byName.delete(name) });
    }
    steps.sort((left, right) => left.at - right.at);
    for (const step of steps) {
      step.run();
    }
  }
  return [...byName.values()];
})();

const policiesOn = (table: string): Policy[] =>
  allPolicies.filter((policy) => policy.table === table);

const policyNamed = (name: string): Policy | undefined =>
  allPolicies.find((policy) => policy.name === name);

/**
 * The pre-membership policies, and the exact predicate each must carry.
 *
 * These are the exemptions from the workspace-keyed rule, so they are listed
 * one by one with the context they read. Each is a narrow question about one
 * row: "is this my membership?" and "is this the invitation my token names?".
 * A new entry here is a deliberate widening of what a connection without a
 * workspace context can reach, which is why the list is explicit and the
 * predicate is asserted rather than merely present.
 */
const BOOTSTRAP_POLICIES: Readonly<
  Record<string, { table: string; command: string; predicate: string }>
> = {
  memberships_self_read: {
    table: "memberships",
    command: "select",
    // `nullif(..., '')` because a transaction-local `set_config` leaves the
    // placeholder as the empty string on that connection, and a bare cast of ''
    // raises 22P02 rather than denying. Migration 0008 records why.
    predicate: "user_id = nullif(current_setting('codehaven.user_id', true), '')::uuid",
  },
  invitations_token_read: {
    table: "invitations",
    command: "select",
    predicate: "token_hash = current_setting('codehaven.invitation_token_hash', true)",
  },
  invitations_token_accept: {
    table: "invitations",
    command: "update",
    predicate: "token_hash = current_setting('codehaven.invitation_token_hash', true)",
  },
  notifications_recipient_read: {
    table: "notifications",
    command: "select",
    // A notification belongs to one person, not to the workspace that caused
    // it: the tenant predicate alone would let any member of a workspace read
    // every other member's list. `nullif(..., '')` for the reason 0008 records.
    predicate: "recipient_id = nullif(current_setting('codehaven.user_id', true), '')::uuid",
  },
  notifications_recipient_acknowledge: {
    table: "notifications",
    command: "update",
    predicate: "recipient_id = nullif(current_setting('codehaven.user_id', true), '')::uuid",
  },
};

/** Table names declared by any migration, so coverage can be asserted over the whole schema. */
const allTables = migrationFiles.flatMap(({ file }) =>
  [
    ...readFileSync(path.join(MIGRATIONS_DIR, file), "utf8").matchAll(/create table ([a-z_]+) \(/g),
  ].map((match) => match[1] ?? ""),
);

test("the policy migration follows the naming and version rules", () => {
  assert.match(POLICY_FILE, MIGRATION_FILE, "the policy migration must match NNNN_name.sql");
  assert.match(
    policySql,
    /^-- schema-version: 5$/m,
    "the policy migration must declare schema-version 5",
  );
  // The runner joins a file with its ledger insert using `\n;\n`; a missing
  // trailing semicolon would fuse the two statements.
  assert.ok(policySql.trimEnd().endsWith(";"), "the policy migration must end with ;");
});

test("every policy-bearing table enables and forces row level security", () => {
  // `enable` turns policies on for ordinary roles; `force` extends them to the
  // table owner, which is the role the API connects as. Without `force` every
  // policy here would be inert in production.
  for (const table of TABLES_WITH_POLICIES) {
    assert.ok(
      allStatements.includes(`alter table ${table} enable row level security`),
      `${table} must enable row level security`,
    );
    assert.ok(
      allStatements.includes(`alter table ${table} force row level security`),
      `${table} must force row level security`,
    );
  }
});

test("every policy-bearing table carries a named policy", () => {
  for (const table of TABLES_WITH_POLICIES) {
    const tablePolicies = policiesOn(table);
    assert.ok(tablePolicies.length > 0, `${table} must carry at least one policy`);
    for (const policy of tablePolicies) {
      assert.ok(
        policy.name.startsWith(`${table}_`),
        `${policy.name} must be named after its table so the SQL stays greppable`,
      );
    }
  }
});

test("every policy reads one of the two context settings, or is a listed exemption", () => {
  assert.ok(
    allPolicies.length >= TABLES_WITH_POLICIES.length,
    "the migrations must define policies",
  );
  for (const policy of allPolicies) {
    if (BOOTSTRAP_POLICIES[policy.name] !== undefined) {
      continue;
    }
    assert.ok(
      policy.body.includes("current_setting('codehaven.workspace_id', true)"),
      `${policy.name} must compare against codehaven.workspace_id, or be listed in BOOTSTRAP_POLICIES`,
    );
  }
});

test("the pre-membership exemptions are exactly the three 0007 defines", () => {
  // A fourth exemption would widen what a connection without a workspace
  // context can reach, so it has to be an edit here, not an omission.
  const bootstrap = allPolicies.filter((policy) => BOOTSTRAP_POLICIES[policy.name] !== undefined);
  assert.deepEqual(
    bootstrap.map((policy) => policy.name).sort(),
    Object.keys(BOOTSTRAP_POLICIES).sort(),
    "the exemption list and the migrations must agree",
  );

  for (const policy of bootstrap) {
    const expected = BOOTSTRAP_POLICIES[policy.name];
    assert.ok(expected !== undefined);
    assert.equal(policy.table, expected.table, `${policy.name} must sit on ${expected.table}`);
    assert.equal(
      policy.command,
      expected.command,
      `${policy.name} must be for ${expected.command}`,
    );
    assert.ok(
      policy.body.includes(expected.predicate),
      `${policy.name} must read exactly "${expected.predicate}"`,
    );
  }
});

test("no pre-membership exemption may insert or delete", () => {
  // The two flows these serve are a read (preview) and one guarded update
  // (accept). Anything that could create or destroy an invitation row through
  // a token hash would be a different, larger decision.
  for (const policy of allPolicies) {
    if (BOOTSTRAP_POLICIES[policy.name] === undefined) {
      continue;
    }
    assert.ok(
      policy.command !== "insert" && policy.command !== "delete",
      `${policy.name} must not permit ${policy.command}`,
    );
  }
});

test("the accept exemption re-checks the token on the row it is about to store", () => {
  // `using` decides which row the update may see; `with check` decides what may
  // be written back. Repeating the predicate is what stops the accept from
  // re-keying the invitation's token or moving it to another workspace.
  const policy = policyNamed("invitations_token_accept");
  assert.ok(policy, "the accept policy must exist");
  const clauses = policy.body.split("with check");
  assert.equal(clauses.length, 2, "the accept must carry a with check clause");
  assert.ok(
    clauses[1]?.includes("token_hash = current_setting('codehaven.invitation_token_hash', true)"),
    "the with check clause must repeat the token predicate",
  );
});

test("no migration adds a policy to an excluded table or a new RLS switch on one", () => {
  // Checked across every migration, not just 0007's: the excluded tables are
  // the authentication path, and a policy added in any file locks sign-in out.
  for (const table of TABLES_WITHOUT_POLICIES) {
    for (const { file, text } of migrationFiles) {
      assert.ok(
        !new RegExp(`create policy [a-z_]+ on ${table}\\b`).test(text),
        `${table} must gain no policy (${file})`,
      );
      assert.ok(
        !text.includes(`alter table ${table} enable row level security`),
        `${table} must stay outside row level security (${file})`,
      );
    }
  }
});

test("no policy or RLS switch touches the authentication path or workspaces", () => {
  for (const table of TABLES_WITHOUT_POLICIES) {
    assert.equal(policiesOn(table).length, 0, `${table} must carry no policy`);
    assert.ok(
      !statements.includes(`alter table ${table} enable row level security`),
      `${table} must not enable row level security; the authentication path reads it with no context set`,
    );
    assert.ok(
      !statements.includes(`alter table ${table} force row level security`),
      `${table} must not force row level security`,
    );
  }
});

test("every table in the schema is either policy-bearing or explicitly excluded", () => {
  // A table added later falls outside both lists and fails here, so the
  // decision "does this table need a policy?" is made deliberately rather than
  // by omission.
  const classified = new Set([...TABLES_WITH_POLICIES, ...TABLES_WITHOUT_POLICIES]);
  for (const table of allTables) {
    assert.ok(
      classified.has(table),
      `${table} must be classified as policed or deliberately unpoliced`,
    );
  }
});

test("audit_events allows append and read but never update or delete", () => {
  // `for all` would authorise UPDATE and DELETE, leaving the append-only
  // intent to convention. One policy per permitted command keeps the audit
  // trail unrewritable through the application's connection.
  const commands = policiesOn("audit_events")
    .map((policy) => policy.command)
    .sort();
  assert.deepEqual(
    commands,
    ["insert", "select"],
    "audit_events must permit exactly select and insert",
  );
  assert.ok(
    !/\bfor (update|delete)\b/.test(statements),
    "no table may grant update or delete on audit events",
  );
});

test("activity_events allows append and read but never update or delete", () => {
  // Same rule as `audit_events`, for a stronger reason: this table is what a
  // reconnecting client replays. A log whose rows can be rewritten lets a
  // writer change what a peer has already been told happened.
  const commands = policiesOn("activity_events")
    .map((policy) => policy.command)
    .sort();
  assert.deepEqual(
    commands,
    ["insert", "select"],
    "activity_events must permit exactly select and insert",
  );
});

test("notifications permits exactly append, read and acknowledge", () => {
  // One policy per permitted command, for the reason `audit_events` records.
  // Three things make this table different from the tenant tables and each is a
  // way to get it wrong: `for all` would let any member of the workspace rewrite
  // another person's row; a missing `update` policy would make the acknowledge
  // route fail with a policy violation rather than a 404; and a `delete` policy
  // would let a recipient destroy the record that they were told.
  //
  // The static shape is asserted here because the live check — `pg_policy` over
  // a migrated database — only runs where a Postgres is available, and a
  // migration rewritten to `for all` must fail on a machine with no database.
  const commands = policiesOn("notifications")
    .map((policy) => policy.command)
    .sort();
  assert.deepEqual(
    commands,
    ["insert", "select", "update"],
    "notifications must permit exactly select, insert and update",
  );
});

test("the tenant policies gate writes as well as reads", () => {
  // `using` filters reads; `with check` refuses writes that would land a row in
  // another workspace. Both together make this a tenant boundary rather than a
  // read filter.
  //
  // Asserted against the EFFECTIVE policy — the one left after every migration
  // has run — because 0008 recreates these by name. `memberships` also carries
  // 0007's pre-membership self-read, which is asserted separately above and is
  // not a tenant boundary.
  for (const table of [
    "memberships",
    "invitations",
    "repository_links",
    // The control plane's six mutable tables. `activity_events` is the seventh
    // and is deliberately not here: it is append-only, so it carries one policy
    // per permitted command instead of `for all`.
    "sessions",
    "session_participants",
    "lanes",
    "plan_steps",
    "step_dependencies",
    "outbox_events",
    // 0011's one table. `activity_events` stays out for the reason above.
    "comments",
    // 0012's one table: a lease is inserted, updated and read.
    "presence",
  ]) {
    const policy = policyNamed(`${table}_workspace_isolation`);
    assert.ok(policy, `${table} must carry a tenant policy`);
    assert.equal(policy.table, table, `${policy.name} must sit on ${table}`);
    assert.equal(policy.command, "all", `${table} must gate every command`);
    assert.match(policy.body, /\busing \(/, `${policy.name} must filter reads`);
    assert.match(policy.body, /\bwith check \(/, `${policy.name} must refuse foreign writes`);
  }
});

test("no policy casts a context setting to uuid without nullif", () => {
  // `set_config(name, value, true)` is transaction-local, but the placeholder it
  // defines is not: Postgres resets a custom GUC to the EMPTY STRING at commit,
  // not to NULL. `current_setting(name, true)` therefore stops returning NULL
  // after the first such transaction on a pooled connection, and a bare
  // `::uuid` cast of '' raises 22P02 — the query errors instead of matching
  // zero rows, which inverts the fail-closed property these policies exist for.
  //
  // Found by the first run of the live port suite against a real Postgres 16;
  // migration 0008 carries the fix. This test is the mechanical guard: any
  // future policy that reintroduces a bare cast fails here rather than in a
  // database nobody runs locally.
  //
  // Checked against the EFFECTIVE policy, not the raw text of every file: 0005
  // still contains the bare casts this rule forbids, because 0008 supersedes
  // them rather than rewriting history. Scanning the raw files would fail on a
  // definition that no longer exists.
  const bareCast = /current_setting\('codehaven\.[a-z_]+', true\)::uuid/;
  const offenders = allPolicies.filter((policy) => bareCast.test(policy.body));
  assert.deepEqual(
    offenders.map((policy) => policy.name),
    [],
    "a context setting must be cast as nullif(current_setting(name, true), '')::uuid",
  );

  // The token policies compare as text and are deliberately exempt: '' never
  // equals a 64-hex digest, so they fail closed without a cast.
  for (const policy of allPolicies.filter((entry) => entry.body.includes("::uuid"))) {
    assert.ok(
      policy.body.includes("nullif(current_setting("),
      `${policy.name} casts to uuid and must use the null-safe form`,
    );
  }
});

test("workspace A's context hides workspace B's rows and refuses B's writes", {
  skip:
    DATABASE_URL === undefined &&
    "DATABASE_URL is not set; the policy test needs a disposable Postgres",
}, async () => {
  const schema = `rls_test_${randomUUID().replaceAll("-", "")}`;
  const role = `rls_caller_${randomUUID().replaceAll("-", "").slice(0, 8)}`;
  const userOne = randomUUID();
  const userTwo = randomUUID();
  const workspaceA = randomUUID();
  const workspaceB = randomUUID();
  const membershipA = randomUUID();
  const membershipB = randomUUID();
  const auditEvent = randomUUID();
  const foreignMembership = randomUUID();
  const localMembership = randomUUID();

  const migrations = migrationFiles
    .map(({ file }) => readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"))
    .join("\n");

  // One script, one transaction: `--single-transaction` in the driver makes
  // the schema and the role disappear if any assertion raises. `set local`
  // requires that transaction, which is why the migrations are applied here
  // rather than through the ledger runner -- the ledger cannot carry a
  // search_path between its per-file calls.
  const script = `create schema ${schema};
set local search_path to ${schema};

${migrations}

-- A superuser or a BYPASSRLS role ignores policies even with \`force\`, so the
-- assertions run as a plain role that owns nothing.
create role ${role} nologin;
grant ${role} to current_user;
grant usage on schema ${schema} to ${role};
grant select, insert, update, delete on all tables in schema ${schema} to ${role};
set local role ${role};

-- The fixtures obey the policy they test: rows are written with their own
-- workspace in context, one workspace at a time.
select set_config('codehaven.workspace_id', '${workspaceA}', true);
insert into users (id, email, display_name) values
  ('${userOne}', '${userOne}@example.test', 'RLS One'),
  ('${userTwo}', '${userTwo}@example.test', 'RLS Two');
insert into workspaces (id, name, owner_user_id) values
  ('${workspaceA}', 'Workspace A', '${userOne}'),
  ('${workspaceB}', 'Workspace B', '${userOne}');
insert into memberships (id, workspace_id, user_id, role) values
  ('${membershipA}', '${workspaceA}', '${userOne}', 'owner');
insert into audit_events (id, workspace_id, actor_user_id, action, target_type) values
  ('${auditEvent}', '${workspaceA}', '${userOne}', 'workspace.created', 'workspace');

select set_config('codehaven.workspace_id', '${workspaceB}', true);
insert into memberships (id, workspace_id, user_id, role) values
  ('${membershipB}', '${workspaceB}', '${userOne}', 'editor');

select set_config('codehaven.workspace_id', '${workspaceA}', true);

do $$
declare
  visible integer;
  foreign_rows integer;
  affected integer;
begin
  select count(*) into visible from memberships;
  if visible <> 1 then
    raise exception 'workspace A should see 1 membership, saw %', visible;
  end if;

  select count(*) into foreign_rows from memberships where workspace_id = '${workspaceB}';
  if foreign_rows <> 0 then
    raise exception 'workspace A can read % membership(s) of workspace B', foreign_rows;
  end if;

  begin
    insert into memberships (id, workspace_id, user_id, role)
      values ('${foreignMembership}', '${workspaceB}', '${userTwo}', 'viewer');
    raise exception 'a membership in workspace B was accepted with workspace A in context';
  exception
    when insufficient_privilege then
      null;
  end;

  begin
    insert into memberships (id, workspace_id, user_id, role)
      values ('${localMembership}', '${workspaceA}', '${userTwo}', 'viewer');
  exception
    when insufficient_privilege then
      raise exception 'a membership in workspace A was refused with workspace A in context';
  end;

  begin
    update audit_events set action = 'tampered';
    get diagnostics affected = row_count;
  exception
    when insufficient_privilege then
      affected := 0;
  end;
  if affected <> 0 then
    raise exception 'audit_events accepted % update(s)', affected;
  end if;

  begin
    delete from audit_events;
    get diagnostics affected = row_count;
  exception
    when insufficient_privilege then
      affected := 0;
  end;
  if affected <> 0 then
    raise exception 'audit_events accepted % delete(s)', affected;
  end if;
end $$;

select set_config('codehaven.workspace_id', '${workspaceB}', true);

do $$
declare
  visible integer;
begin
  select count(*) into visible from memberships;
  if visible <> 1 then
    raise exception 'workspace B should see 1 membership, saw %', visible;
  end if;
end $$;

-- The empty-string regression, asserted where the fix lives. A transaction-local
-- set_config leaves the placeholder as '' on this connection once the
-- transaction ends, so a policy that cast it directly would raise here instead
-- of returning zero rows. Setting '' explicitly reproduces that state.
select set_config('codehaven.workspace_id', '', true);

do $$
declare
  visible integer;
begin
  select count(*) into visible from memberships;
  if visible <> 0 then
    raise exception 'an empty context saw % membership(s)', visible;
  end if;
end $$;

reset role;
drop schema ${schema} cascade;
drop role ${role};
`;

  const { execute } = createPsqlDriver({ databaseUrl: DATABASE_URL ?? "" });
  await execute(script, "row level security isolation");
});
