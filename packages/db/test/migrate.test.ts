import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import {
  applyMigrations,
  type MigrationExecutor,
  type MigrationLedgerReader,
} from "../src/migrate.ts";

const FIXED_NOW = "2026-01-01T00:00:00.000Z";

const directories: string[] = [];

after(() => {
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const makeMigrationsDir = (files: Record<string, string>): string => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-db-"));
  directories.push(directory);
  for (const [name, sql] of Object.entries(files)) {
    writeFileSync(path.join(directory, name), sql);
  }
  return directory;
};

type RecordedCall = { readonly sql: string; readonly label: string };

/**
 * A fake executor that records every `(sql, label)` pair. It also maintains the ledger it is
 * asked to write, so a second `applyMigrations` call sees the same history Postgres would.
 */
const createFakeExecutor = (
  options: { readonly applied?: readonly string[]; readonly failOn?: string } = {},
) => {
  const calls: RecordedCall[] = [];
  const applied = new Set<string>(options.applied ?? []);

  const execute: MigrationExecutor = async (sql, label) => {
    calls.push({ sql, label });
    if (label === options.failOn) {
      throw new Error(`executor refused ${label}`);
    }
    const recorded = /insert into schema_migrations \(version, name, applied_at\) values \('(\d{4})'/.exec(
      sql,
    );
    const version = recorded?.[1];
    if (version !== undefined) {
      applied.add(version);
    }
  };

  const readApplied: MigrationLedgerReader = async () => [...applied].sort();

  return { execute, readApplied, calls, applied };
};

test("applies migrations in ascending version order and records each one", async () => {
  const migrationsDir = makeMigrationsDir({
    "0002_second.sql": "select 'second';",
    "0010_tenth.sql": "select 'tenth';",
    "0001_first.sql": "select 'first';\nselect 'first again';",
  });
  const fake = createFakeExecutor();

  const result = await applyMigrations({
    migrationsDir,
    execute: fake.execute,
    readApplied: fake.readApplied,
    now: () => FIXED_NOW,
  });

  assert.deepEqual(result.applied, [
    { version: "0001", name: "first", appliedAt: FIXED_NOW },
    { version: "0002", name: "second", appliedAt: FIXED_NOW },
    { version: "0010", name: "tenth", appliedAt: FIXED_NOW },
  ]);
  assert.deepEqual(result.skipped, []);

  // The ledger-create call, then exactly one call per migration.
  assert.deepEqual(
    fake.calls.map((call) => call.label),
    ["create schema_migrations", "0001_first.sql", "0002_second.sql", "0010_tenth.sql"],
  );

  // Each migration call carries the whole file plus its ledger insert, in that order.
  const bodies = [
    "select 'first';\nselect 'first again';",
    "select 'second';",
    "select 'tenth';",
  ];
  fake.calls.slice(1).forEach((call, index) => {
    assert.ok(call.sql.startsWith(`${bodies[index] as string}\n;\n`), call.label);
    assert.match(call.sql, /insert into schema_migrations \(version, name, applied_at\) values \(/);
    assert.match(call.sql, /values \('00\d{2}'/);
  });
});

test("creates the schema_migrations ledger before any migration runs", async () => {
  const migrationsDir = makeMigrationsDir({ "0001_first.sql": "select 1;" });
  const fake = createFakeExecutor();

  await applyMigrations({ migrationsDir, execute: fake.execute, readApplied: fake.readApplied });

  const [first] = fake.calls;
  assert.ok(first);
  assert.equal(first.label, "create schema_migrations");
  assert.match(first.sql, /create table if not exists schema_migrations/);
  assert.match(first.sql, /version text primary key/);
  assert.match(first.sql, /applied_at timestamptz not null/);
  assert.ok(!first.sql.includes("insert into schema_migrations"));
});

test("skips versions already recorded in the ledger", async () => {
  const migrationsDir = makeMigrationsDir({
    "0001_first.sql": "select 'first';",
    "0002_second.sql": "select 'second';",
  });
  const fake = createFakeExecutor({ applied: ["0001"] });

  const result = await applyMigrations({
    migrationsDir,
    execute: fake.execute,
    readApplied: fake.readApplied,
    now: () => FIXED_NOW,
  });

  assert.deepEqual(result.skipped, ["0001"]);
  assert.deepEqual(
    result.applied.map((migration) => migration.version),
    ["0002"],
  );
  assert.ok(!fake.calls.some((call) => call.label === "0001_first.sql"));
});

test("without a ledger reader every migration is treated as pending", async () => {
  const migrationsDir = makeMigrationsDir({ "0001_first.sql": "select 'first';" });
  const fake = createFakeExecutor({ applied: ["0001"] });

  const result = await applyMigrations({ migrationsDir, execute: fake.execute });

  assert.deepEqual(result.skipped, []);
  assert.deepEqual(
    result.applied.map((migration) => migration.version),
    ["0001"],
  );
});

test("a second run applies nothing", async () => {
  const migrationsDir = makeMigrationsDir({
    "0001_first.sql": "select 'first';",
    "0002_second.sql": "select 'second';",
  });
  const fake = createFakeExecutor();

  await applyMigrations({
    migrationsDir,
    execute: fake.execute,
    readApplied: fake.readApplied,
    now: () => FIXED_NOW,
  });
  const second = await applyMigrations({
    migrationsDir,
    execute: fake.execute,
    readApplied: fake.readApplied,
    now: () => FIXED_NOW,
  });

  assert.deepEqual(second, { applied: [], skipped: ["0001", "0002"] });
});

test("rejects a file name that does not match the pattern", async () => {
  const migrationsDir = makeMigrationsDir({
    "1_bad.sql": "select 1;",
    "0001_good.sql": "select 1;",
  });
  const fake = createFakeExecutor();

  await assert.rejects(
    applyMigrations({ migrationsDir, execute: fake.execute }),
    /Migration file name must match NNNN_name\.sql: 1_bad\.sql/,
  );
  assert.equal(fake.calls.length, 0);
});

test("rejects duplicate version prefixes before running anything", async () => {
  const migrationsDir = makeMigrationsDir({
    "0002_alpha.sql": "select 'alpha';",
    "0002_beta.sql": "select 'beta';",
  });
  const fake = createFakeExecutor();

  await assert.rejects(
    applyMigrations({ migrationsDir, execute: fake.execute }),
    /Duplicate migration version 0002/,
  );
  assert.equal(fake.calls.length, 0);
});

test("propagates an executor failure on a migration call and records nothing", async () => {
  const migrationsDir = makeMigrationsDir({
    "0001_first.sql": "select 'first';",
    "0002_second.sql": "select 'second';",
  });
  const fake = createFakeExecutor({ failOn: "0001_first.sql" });

  await assert.rejects(
    applyMigrations({
      migrationsDir,
      execute: fake.execute,
      readApplied: fake.readApplied,
      now: () => FIXED_NOW,
    }),
    /executor refused 0001_first\.sql/,
  );

  assert.deepEqual([...fake.applied], []);
  assert.deepEqual(
    fake.calls.map((call) => call.label),
    ["create schema_migrations", "0001_first.sql"],
  );
  // The failing call was the whole batch, so the ledger insert never ran on its own.
  assert.match(fake.calls[1]?.sql as string, /insert into schema_migrations/);
});

test("uses the injected clock for appliedAt", async () => {
  const migrationsDir = makeMigrationsDir({ "0001_first.sql": "select 1;" });
  const fake = createFakeExecutor();
  const stamp = "2026-05-06T07:08:09.000Z";

  const result = await applyMigrations({
    migrationsDir,
    execute: fake.execute,
    readApplied: fake.readApplied,
    now: () => stamp,
  });

  assert.equal(result.applied[0]?.appliedAt, stamp);
  const record = fake.calls.find((call) => call.label === "0001_first.sql");
  assert.ok(record);
  assert.match(record.sql, /'2026-05-06T07:08:09\.000Z'/);
});

test("accepts an empty migrations directory", async () => {
  const migrationsDir = makeMigrationsDir({});
  const fake = createFakeExecutor();

  const result = await applyMigrations({ migrationsDir, execute: fake.execute });

  assert.deepEqual(result, { applied: [], skipped: [] });
});
