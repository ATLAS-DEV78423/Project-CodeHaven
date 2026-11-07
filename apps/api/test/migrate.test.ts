import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Pool } from "pg";
import { MigrationDirectoryMissing, migrateDatabase, SchemaBehindError } from "../src/migrate.ts";

/**
 * The startup gate: a server applies the schema before it listens, and refuses
 * to start when it cannot.
 *
 * Every test here owns a throwaway database rather than using the shared
 * `DATABASE_URL` one. The shared database is already migrated by the adapter
 * suites, so "an empty database gets the schema" asserted against it would
 * either fail for a reason that has nothing to do with this code or be weakened
 * until it proves nothing. Creating and dropping a database per test is what
 * makes the claim real. It also means the role needs CREATEDB — deliberately
 * not superuser, which would satisfy every row-level-security policy while
 * proving nothing.
 *
 * The suite skips unless `DATABASE_URL` is set; CI supplies a Postgres 16 with
 * the same non-superuser role the rest of the live suites use.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = !DATABASE_URL && "DATABASE_URL is not set; no Postgres is available here";

const databaseUrl = (): string => {
  if (DATABASE_URL === undefined) {
    throw new Error("DATABASE_URL is not set");
  }
  return DATABASE_URL;
};

/** The shared URL, retargeted at `database`. */
const urlFor = (database: string): string => {
  const url = new URL(databaseUrl());
  url.pathname = `/${database}`;
  return url.toString();
};

/**
 * Create a database, hand a pool for it to `run`, then drop it.
 *
 * The name is derived from a UUID and the role is whatever `DATABASE_URL`
 * connects as, so the owner is the same role that has to connect to it.
 * `with (force)` on the drop is what makes the cleanup reliable: a pool that
 * has just ended can still leave a connection winding down, and a leftover
 * database would poison the next run.
 */
const withFreshDatabase = async (run: (pool: Pool) => Promise<void>): Promise<void> => {
  const name = `codehaven_migrate_${randomUUID().replaceAll("-", "")}`;
  const admin = new Pool({ connectionString: databaseUrl() });
  try {
    await admin.query(`create database ${name}`);
  } finally {
    await admin.end();
  }

  const pool = new Pool({ connectionString: urlFor(name) });
  try {
    await run(pool);
  } finally {
    await pool.end();
    const teardown = new Pool({ connectionString: databaseUrl() });
    try {
      await teardown.query(`drop database if exists ${name} with (force)`);
    } finally {
      await teardown.end();
    }
  }
};

test("a server on an empty database creates the schema before it listens", {
  skip: SKIP_REASON,
}, async () => {
  await withFreshDatabase(async (pool) => {
    const outcome = await migrateDatabase(pool);

    assert.equal(outcome.applied.length, 20);
    assert.equal(outcome.version, 20);
    const tables = await pool.query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname = 'public'",
    );
    assert.ok(tables.rows.some((row) => row.tablename === "lane_events"));
  });
});

test("a second start applies nothing and reports the same version", {
  skip: SKIP_REASON,
}, async () => {
  await withFreshDatabase(async (pool) => {
    const first = await migrateDatabase(pool);
    assert.equal(first.applied.length, 20);

    const second = await migrateDatabase(pool);
    assert.deepEqual(second.applied, []);
    assert.equal(second.version, 20);
  });
});

test("a missing migrations directory fails loudly instead of starting", {
  skip: SKIP_REASON,
}, async () => {
  await withFreshDatabase(async (pool) => {
    await assert.rejects(
      migrateDatabase(pool, { migrationsDir: "/nonexistent/migrations" }),
      MigrationDirectoryMissing,
    );
  });
});

test("an empty migrations directory fails loudly instead of starting", {
  skip: SKIP_REASON,
}, async () => {
  const empty = await mkdtemp(path.join(tmpdir(), "codehaven-migrations-"));
  try {
    await withFreshDatabase(async (pool) => {
      // A directory that exists but holds no `.sql` files is what a packaging
      // step that copies the folder and not its contents produces. Without the
      // check it would migrate nothing and report version 0, and the server
      // would listen against a schema with no tables.
      await assert.rejects(
        migrateDatabase(pool, { migrationsDir: empty }),
        MigrationDirectoryMissing,
      );
    });
  } finally {
    await rm(empty, { recursive: true, force: true });
  }
});

test("a database ahead of this build is refused before anything is written", {
  skip: SKIP_REASON,
}, async () => {
  await withFreshDatabase(async (pool) => {
    await migrateDatabase(pool);

    await pool.query(
      "insert into schema_migrations (version, name, applied_at) " +
        "values ('0021', 'from_a_newer_build', now())",
    );
    // Leave the run something it could apply: if the refusal happened after
    // `applyMigrations` — the ordering this test exists to forbid — 0020 would
    // be applied and its ledger row would come back. 0020 is browser activity,
    // so the fake future version has to be one beyond it.
    await pool.query("delete from schema_migrations where version = '0020'");

    await assert.rejects(migrateDatabase(pool), (error: unknown) => {
      assert.ok(error instanceof SchemaBehindError);
      assert.ok(
        !error.message.includes("postgres://"),
        "the message must not carry the connection string",
      );
      assert.ok(!/[/\\]/.test(error.message), "the message must not carry a path");
      return true;
    });

    const ledger = await pool.query<{ version: string }>(
      "select version from schema_migrations where version in ('0020', '0021') order by version",
    );
    assert.deepEqual(
      ledger.rows.map((row) => row.version),
      ["0021"],
    );
  });
});
