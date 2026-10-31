// One live database, reproducible on a machine that has no Docker.
//
// The role the tests connect as must be `nosuperuser` and `nobypassrls`: a
// superuser role makes every row-level-security test pass while proving
// nothing (progress.md §8.3, the vacuous-gate failure mode). `initdb` makes
// whichever user it is given the cluster superuser, so the cluster is
// initialised as `postgres` and the application role is created beside it —
// using `codehaven` as the initdb user would quietly hand every test a
// superuser.
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const DATA_DIR = path.resolve(".local/postgres");
const PORT = 55432;
const DATABASE = "codehaven_test";
const ROLE = "codehaven";
const PASSWORD = "codehaven";
const SUPERUSER = { user: "postgres", password: "postgres" };

const instance = () =>
  new EmbeddedPostgres({
    databaseDir: DATA_DIR,
    port: PORT,
    ...SUPERUSER,
    persistent: true,
    onLog: () => {},
  });

// `initialise()` runs `initdb` unconditionally and `initdb` refuses a
// non-empty directory, so a second `up` on an existing cluster would fail. The
// cluster's own version marker is the test for "already initialised".
const initialised = async () => {
  try {
    await readFile(path.join(DATA_DIR, "PG_VERSION"), "utf8");
    return true;
  } catch {
    return false;
  }
};

const up = async () => {
  const pg = instance();
  if (!(await initialised())) await pg.initialise();
  await pg.start();

  const client = pg.getPgClient();
  await client.connect();
  try {
    // `createdb` is what lets `apps/api/test/migrate.test.ts` own a throwaway
    // database per test instead of asserting "an empty database" against the
    // shared, already-migrated one. It does not bypass row-level security the
    // way a superuser would. The `else` brings a role created before this
    // change up to date: the cluster is persistent, so `up` runs against an
    // existing role far more often than against a fresh one.
    await client.query(
      `do $$ begin
         if not exists (select 1 from pg_roles where rolname = '${ROLE}') then
           create role ${ROLE} login password '${PASSWORD}' nosuperuser nobypassrls createdb;
         else
           alter role ${ROLE} createdb;
         end if;
       end $$;`,
    );
    const existing = await client.query("select 1 from pg_database where datname = $1", [DATABASE]);
    if (existing.rowCount === 0) {
      await client.query(`create database ${DATABASE} owner ${ROLE}`);
    }
  } finally {
    await client.end();
  }

  console.log(`DATABASE_URL=postgres://${ROLE}:${PASSWORD}@127.0.0.1:${PORT}/${DATABASE}`);
  // The server writes to this process's stderr pipe, so it dies when this
  // process exits. `up` therefore stays in the foreground as its supervisor:
  // leave it running in one terminal (or in the background) and stop it with
  // `down` or Ctrl-C.
  console.log(`serving on 127.0.0.1:${PORT} — stop it with \`node scripts/live-db.mjs down\``);
};

// `stop()` needs the handle of the process this call started, so it cannot
// reach a server started by an earlier invocation. Postgres records its own pid
// in the data directory; stopping by that pid is what the library does too
// (`taskkill /f /t` on Windows).
const down = async () => {
  let pid;
  try {
    pid = Number.parseInt(
      (await readFile(path.join(DATA_DIR, "postmaster.pid"), "utf8")).split("\n")[0],
      10,
    );
  } catch {
    console.error("no running database: .local/postgres/postmaster.pid is absent");
    process.exit(1);
  }
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(pid), "/f", "/t"], { stdio: "ignore" });
  } else {
    process.kill(pid, "SIGINT");
  }
  console.log(`stopped ${pid}`);
};

const command = process.argv[2];
if (command === "up") await up();
else if (command === "down") await down();
else {
  console.error("usage: node scripts/live-db.mjs up|down");
  process.exit(1);
}
