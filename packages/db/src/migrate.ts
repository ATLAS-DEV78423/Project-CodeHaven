// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so the runner can read the migrations directory.
/// <reference types="node" />
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

/** Runs one SQL script against the database. */
export type MigrationExecutor = (sql: string, label: string) => Promise<void>;

/** Reads the versions already recorded in `schema_migrations`, oldest first. */
export type MigrationLedgerReader = () => Promise<readonly string[]>;

export type AppliedMigration = {
  readonly version: string;
  readonly name: string;
  readonly appliedAt: string;
};

export type MigrationResult = {
  readonly applied: readonly AppliedMigration[];
  readonly skipped: readonly string[];
};

const MIGRATION_FILE = /^(?<version>\d{4})_(?<name>[a-z0-9_]+)\.sql$/;

const CREATE_LEDGER = `create table if not exists schema_migrations (
  version text primary key,
  name text not null,
  applied_at timestamptz not null
)`;

type MigrationFile = {
  readonly version: string;
  readonly name: string;
  readonly file: string;
};

const parseMigrationFile = (file: string): MigrationFile => {
  const match = MIGRATION_FILE.exec(file);
  const version = match?.groups?.version;
  const name = match?.groups?.name;
  if (version === undefined || name === undefined) {
    throw new Error(`Migration file name must match NNNN_name.sql: ${file}`);
  }
  return { version, name, file };
};

const sqlLiteral = (value: string): string => `'${value.replaceAll("'", "''")}'`;

const recordStatement = (migration: MigrationFile, appliedAt: string): string =>
  `insert into schema_migrations (version, name, applied_at) values (${sqlLiteral(
    migration.version,
  )}, ${sqlLiteral(migration.name)}, ${sqlLiteral(appliedAt)})`;

/**
 * Applies every pending migration in `migrationsDir` in ascending version order.
 *
 * File names must match `NNNN_name.sql`; a malformed name or a duplicate version prefix is an
 * error raised before anything runs. Each migration and its ledger row are sent as a single
 * executor call, so a caller whose executor is transactional applies both or neither.
 * `readApplied` is the history to skip; when absent the ledger is treated as empty.
 */
export const applyMigrations = async (options: {
  readonly migrationsDir: string;
  readonly execute: MigrationExecutor;
  readonly readApplied?: MigrationLedgerReader;
  readonly now?: () => string;
}): Promise<MigrationResult> => {
  const { migrationsDir, execute, readApplied } = options;
  const now = options.now ?? (() => new Date().toISOString());

  const entries = await readdir(migrationsDir, { withFileTypes: true });
  const migrations = entries
    .filter((entry) => entry.isFile())
    .map((entry) => parseMigrationFile(entry.name));

  const seen = new Map<string, string>();
  for (const migration of migrations) {
    const duplicate = seen.get(migration.version);
    if (duplicate !== undefined) {
      throw new Error(
        `Duplicate migration version ${migration.version}: ${duplicate} and ${migration.file}`,
      );
    }
    seen.set(migration.version, migration.file);
  }

  migrations.sort((left, right) => Number(left.version) - Number(right.version));

  await execute(CREATE_LEDGER, "create schema_migrations");

  const appliedVersions = new Set<string>(readApplied === undefined ? [] : await readApplied());

  const applied: AppliedMigration[] = [];
  const skipped: string[] = [];

  for (const migration of migrations) {
    if (appliedVersions.has(migration.version)) {
      skipped.push(migration.version);
      continue;
    }

    const sql = await readFile(path.join(migrationsDir, migration.file), "utf8");
    const appliedAt = now();

    // One call: the migration body and its ledger row must succeed or fail together.
    const batch = `${sql}\n;\n${recordStatement(migration, appliedAt)}`;
    await execute(batch, migration.file);

    applied.push({ version: migration.version, name: migration.name, appliedAt });
  }

  return { applied, skipped };
};
