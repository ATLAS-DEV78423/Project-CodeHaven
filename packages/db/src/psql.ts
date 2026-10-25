// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so the executor can spawn psql.
/// <reference types="node" />
import { spawn } from "node:child_process";
import type { MigrationExecutor, MigrationLedgerReader } from "./migrate.ts";

/**
 * Runs `sql` through `psql`. Stdout is returned unaligned and tuple-only (`-A -t`) so a
 * `select` yields one value per line; DDL and DML simply produce no output. The script runs in
 * a single transaction (`--single-transaction`), so one call is one atomic unit: either every
 * statement in `sql` takes effect or none does.
 */
const runPsql = (
  psqlPath: string,
  databaseUrl: string,
  sql: string,
  label: string,
): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = spawn(psqlPath, [
      "-d",
      databaseUrl,
      "-X",
      "-q",
      "-A",
      "-t",
      "--single-transaction",
      "-v",
      "ON_ERROR_STOP=1",
      "-f",
      "-",
    ]);

    let stdout = "";
    let stderr = "";

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      reject(new Error(`psql could not run ${label}: ${error.message}`));
    });
    child.on("close", (code) => {
      if (code === 0) {
        resolve(stdout);
        return;
      }
      reject(new Error(`psql failed for ${label} (exit ${code}): ${stderr.trim()}`));
    });
    // psql can exit before reading stdin (bad URL, missing binary); the close handler reports it.
    child.stdin.on("error", () => {});

    child.stdin.end(sql);
  });

/** The two capabilities the runner needs from Postgres, kept separate and explicit. */
export type PsqlDriver = {
  readonly execute: MigrationExecutor;
  readonly readApplied: MigrationLedgerReader;
};

/** Creates an executor and a ledger reader that both shell out to `psql`. */
export const createPsqlDriver = (options: {
  readonly databaseUrl: string;
  readonly psqlPath?: string;
}): PsqlDriver => {
  const psqlPath = options.psqlPath ?? "psql";

  const execute: MigrationExecutor = async (sql, label) => {
    await runPsql(psqlPath, options.databaseUrl, sql, label);
  };

  const readApplied: MigrationLedgerReader = async () => {
    const stdout = await runPsql(
      psqlPath,
      options.databaseUrl,
      "select version from schema_migrations order by version",
      "read schema_migrations",
    );
    return stdout
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  };

  return { execute, readApplied };
};
