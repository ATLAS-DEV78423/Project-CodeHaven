import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { applyMigrations } from "@codehaven/db";
import type { Pool } from "pg";

/**
 * Bring the database up to the schema this build expects, before the server
 * listens.
 *
 * `@codehaven/db` existed with no production caller: a server started against
 * a fresh database found no tables, no policies and no `lane_events`, and then
 * failed every route with a SQL error that reads like a code defect. This is
 * the one place that turns "the migrations package exists" into "the server
 * cannot run without them".
 *
 * It fails loudly in both directions:
 *
 * - no migrations directory, or a directory that holds no migrations (a
 *   packaged build that shipped only `.js`, or copied the folder and not its
 *   contents), throws instead of starting against an empty schema — the vacuous
 *   gate again, in production;
 * - a database that names a version this build does not ship throws, because a
 *   server older than its database would otherwise serve queries against
 *   columns it does not know. That read happens before anything is applied, so
 *   a database ahead of this build is never written to at all.
 */
export type MigrationOutcome = {
  readonly applied: readonly string[];
  readonly version: number;
};

/**
 * Thrown when the migrations directory is absent or contains no migrations, so
 * the server cannot start.
 */
export class MigrationDirectoryMissing extends Error {
  constructor() {
    // The directory's path is deliberately not carried: it is a path, and an
    // error message is not the place for one.
    super("the migrations directory is missing");
    this.name = "MigrationDirectoryMissing";
  }
}

/** Thrown when the database has a schema version this build does not ship. */
export class SchemaBehindError extends Error {
  constructor(options: { readonly databaseVersion: number; readonly shippedVersion: number }) {
    super(
      `the database is at schema version ${options.databaseVersion}, ` +
        `but this build ships version ${options.shippedVersion}`,
    );
    this.name = "SchemaBehindError";
  }
}

/**
 * Resolved from this module, so it is right both from `src/` and from the
 * compiled `dist/`. `tsc --build` emits `.js` and not the `.sql` files, which is
 * exactly why the caller checks that it exists.
 */
const defaultMigrationsDir = (): string =>
  path.join(import.meta.dirname, "../../../packages/db/migrations");

const highest = (versions: readonly string[]): number =>
  versions.reduce((max, version) => Math.max(max, Number(version)), 0);

/** Postgres' `undefined_table`: on a first start the ledger does not exist yet. */
const UNDEFINED_TABLE = "42P01";

/** The shape `applyMigrations` accepts; anything else in the directory is not a migration. */
const SHIPPED_MIGRATION = /^(\d{4})_[a-z0-9_]+\.sql$/;

/** The versions this build ships, read without touching the database. */
const shippedVersions = (migrationsDir: string): readonly string[] =>
  readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => SHIPPED_MIGRATION.exec(entry.name)?.[1])
    .filter((version): version is string => version !== undefined);

/**
 * The ledger as it stands now. A missing table means nothing has been applied
 * yet, which is not an error; every other failure is.
 */
const readLedger = async (pool: Pool): Promise<readonly string[]> => {
  try {
    const result = await pool.query<{ version: string }>(
      "select version from schema_migrations order by version",
    );
    return result.rows.map((row) => row.version);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === UNDEFINED_TABLE
    ) {
      return [];
    }
    throw error;
  }
};

export const migrateDatabase = async (
  pool: Pool,
  options: { readonly migrationsDir?: string } = {},
): Promise<MigrationOutcome> => {
  const migrationsDir = options.migrationsDir ?? defaultMigrationsDir();
  if (!existsSync(migrationsDir)) throw new MigrationDirectoryMissing();

  // Read the ledger and this build's version before anything runs, so a
  // database from a newer build is refused while it is still untouched. Doing
  // this after `applyMigrations` would mean applying a migration to a database
  // this build has just declared it does not understand.
  const ledger = await readLedger(pool);
  const databaseVersion = highest(ledger);
  const shippedVersion = highest(shippedVersions(migrationsDir));
  if (databaseVersion > shippedVersion) {
    throw new SchemaBehindError({ databaseVersion, shippedVersion });
  }

  const outcome = await applyMigrations({
    migrationsDir,
    execute: async (sql) => {
      await pool.query(sql);
    },
    // The pre-flight read is the ledger `applyMigrations` would have read
    // itself: it happens first, so nothing can have been recorded since.
    readApplied: async () => ledger,
  });

  const version = highest([
    ...outcome.applied.map((migration) => migration.version),
    ...outcome.skipped,
  ]);
  // A directory that exists but holds no migrations is the same vacuous start
  // as a missing one: `version` is 0 and the server would listen against no
  // tables.
  if (version === 0) throw new MigrationDirectoryMissing();

  return { applied: outcome.applied.map((migration) => migration.version), version };
};
