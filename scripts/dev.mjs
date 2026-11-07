// One command that starts the whole product for a person to look at.
//
// `node scripts/dev.mjs` brings up, in order, the embedded database (through
// `live-db.mjs`'s own mechanism), the API with the development seed, and the
// BFF pointed at that API; when all three answer, it prints the front-door
// URL, the sign-in address, and the ids the seed created, and stays in the
// foreground until you press Ctrl-C. Every child it started dies with it,
// including the database server.
//
// `node scripts/dev.mjs --check` is the gate, not a demo: it probes the two
// wires a person's first click depends on — the unauthenticated workspace
// read answers 401, and the sign-in page answers 200 with HTML — prints what
// it probed and what it got, and exits non-zero on any miss. It runs against
// an already-started stack, so an evidence bundle can run it in one line.
//
// No secret crosses stdout: the generated seed password goes to the API's
// environment and, once the seed has PROVED it by signing in, to
// `.local/dev-credentials.txt` (gitignored) — never to a log (AGENTS.md §5.3);
// the `DATABASE_URL` line `live-db.mjs up` prints is parsed from the child's
// stdout and swallowed, not forwarded. The file is written after the API is up
// and not before, so a run the seed refuses leaves it exactly as it found it
// (Task 3c): the record of the working password is never overwritten by a
// password that opens nothing. A refusal prints one sentence saying what to do,
// once, and the stack exits non-zero without a second attempt — another attempt
// is another failed sign-in against the throttle.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";

const ROOT = path.resolve(import.meta.dirname, "..");

// The defaults every .env.example already documents; this script pins them so
// the printed URLs and the probed URLs are the same URLs. The database's port
// is not repeated here — `live-db.mjs` owns it and prints the URL.
const API_PORT = 8080;
const BFF_PORT = 4300;
const API_ORIGIN = `http://127.0.0.1:${API_PORT}`;
const FRONT_DOOR = `http://127.0.0.1:${BFF_PORT}`;
const SEED_EMAIL = "dev@codehaven.local";
const CREDENTIALS_FILE = ".local/dev-credentials.txt";

// First run on a machine initialises the cluster (initdb) and the API applies
// every migration; both are minutes, not seconds.
const DB_TIMEOUT_MS = 180_000;
const API_TIMEOUT_MS = 180_000;
const BFF_TIMEOUT_MS = 30_000;

// How long the parent waits for an exited child's pipes to drain before it
// prints the failure. `exit` fires while the last bytes are still in the pipe,
// and the refusal sentence is decided on that output.
const DRAIN_TIMEOUT_MS = 2_000;

// The seed's own refusal, thrown by `apps/api/src/dev-seed.ts` when the account
// exists and the password this run handed it does not open it. A fixed code,
// matched on the child's output and echoed back only as the child's own line —
// never with a value attached.
const SEED_CREDENTIAL_MISMATCH = "seed-credential-mismatch";

// One sentence, printed once, and it names only what a person can actually do:
// the file is the only record of the working password, so restoring it is the
// fix. `scripts/live-db.mjs` accepts `up` and `down`, and `down` stops the
// server by the pid in `.local/postgres` without deleting anything — so there is
// no reset to reach for, and the 15-minute sign-in lock a fifth refusal sets
// (`credentials/accounts.ts:327-333`, `SIGN_IN_LOCK_DURATION_MS`) lifts on its
// own. No secret appears here.
const SEED_PASSWORD_REMEDY =
  `the seed refused the stored password, so ${CREDENTIALS_FILE} was left exactly as it was — ` +
  "restore the password that created this cluster's dev account into that file (there is no reset to " +
  "run: `node scripts/live-db.mjs down` only stops the server and keeps .local/postgres), and let the " +
  "15-minute sign-in lock a string of refusals sets lapse on its own before trying again.";

const dev = (line) => process.stdout.write(`dev: ${line}\n`);
const die = async (reason) => {
  await stopAll(reason, 1);
};

// ---------------------------------------------------------------------------
// --check — the gate
// ---------------------------------------------------------------------------

const probe = async ({ url, expectStatus, expectHtml }) => {
  try {
    const response = await fetch(url, { redirect: "manual" });
    const contentType = response.headers.get("content-type") ?? "(no content-type)";
    await response.body?.cancel();
    const statusOk = response.status === expectStatus;
    const typeOk = !expectHtml || contentType.includes("text/html");
    const want = expectHtml ? `expected ${expectStatus} with HTML` : `expected ${expectStatus}`;
    dev(`check GET ${url} -> ${response.status} ${contentType} (${want})`);
    return statusOk && typeOk;
  } catch (error) {
    const detail =
      error instanceof Error && error.cause ? `${error.message} ${error.cause}` : error;
    dev(`check GET ${url} -> no answer (${detail}) (${expectStatus} expected)`);
    return false;
  }
};

const runCheck = async () => {
  const checks = [
    // The proxy maps `/bff/api/*` to the API's `/v1/*` — the workspace read is
    // `/bff/api/workspaces`. (The plan named `/bff/api/v1/workspaces`; that
    // path doubles the prefix and answers 404, and the intent — an
    // unauthenticated workspace read refused with 401 — lives here.)
    { url: `${FRONT_DOOR}/bff/api/workspaces`, expectStatus: 401 },
    { url: `${FRONT_DOOR}/sign-in`, expectStatus: 200, expectHtml: true },
  ];
  let failed = 0;
  for (const check of checks) {
    if (!(await probe(check))) failed += 1;
  }
  dev(failed === 0 ? "check passed: 2 of 2" : `check FAILED: ${failed} of 2 probes missed`);
  // `exitCode`, not `process.exit`: exiting with a half-closed socket trips a
  // libuv assertion on Windows.
  process.exitCode = failed === 0 ? 0 : 1;
};

// ---------------------------------------------------------------------------
// the stack
// ---------------------------------------------------------------------------

/** Live children and the one flag that says the teardown has already begun. */
const children = [];
let shuttingDown = false;

/**
 * Whether a child's output carried the seed's credential refusal, and whether
 * the remedy for it has been said. Both are decided once, by whoever ends the
 * stack — see `stopAll`.
 */
let seedRefusedStoredPassword = false;
let remedyPrinted = false;

const noteFailureMarkers = (text) => {
  if (text.includes(SEED_CREDENTIAL_MISMATCH)) seedRefusedStoredPassword = true;
};

/**
 * A started child with its stdout split into lines.
 *
 * `take` is what a readiness wait consumes; everything not taken is forwarded
 * with the child's name on the front, except lines matching `swallow` — the
 * database's connection string and the seed's raw line are read here and never
 * echoed. stderr is forwarded under the same prefix: nothing on it is a
 * credential, and a refused start is unreadable without it.
 */
const startChild = async (name, args, env, { swallow = [] } = {}) => {
  const spawned = spawn(process.execPath, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = new Promise((resolve) => {
    spawned.once("exit", (code, signal) => resolve({ code, signal }));
  });
  // Every byte the child wrote is delivered before this resolves; `exit` is not
  // that moment, and the refusal sentence is decided from the child's output.
  const drained = new Promise((resolve) => {
    spawned.once("close", resolve);
  });
  const pending = [];
  const lines = createInterface({ input: spawned.stdout });
  lines.on("line", (line) => {
    noteFailureMarkers(line);
    // A waiter consumes its line and it is never echoed twice; the seed's
    // raw line is both taken and swallowed. A line that matches no waiter
    // and is on the swallow list — the connection string arriving before the
    // wait was registered — is dropped, not forwarded.
    const index = pending.findIndex((waiter) => waiter.matches(line) !== undefined);
    if (index !== -1) {
      const waiter = pending.splice(index, 1)[0];
      clearTimeout(waiter.timer);
      waiter.resolve(waiter.matches(line));
      return;
    }
    if (swallow.some((pattern) => pattern.test(line))) return;
    dev(`[${name}] ${line}`);
  });
  spawned.stderr.setEncoding("utf8");
  spawned.stderr.on("data", (chunk) => {
    noteFailureMarkers(chunk);
    process.stdout.write(`[${name}] ${chunk}`);
  });
  const child = { name, spawned, exited, drained };
  children.push(child);
  // A crash must not leave the siblings running silently: the exit is observed
  // whether or not anyone is waiting on readiness.
  void exited.then(({ code, signal }) => {
    if (!shuttingDown) {
      void die(`${name} exited (${signal === null ? `code ${code}` : `signal ${signal}`})`);
    }
  });
  return {
    ...child,
    /** Resolves with the first captured value a predicate returns for a line,
     * rejects if the child exits or the timeout passes first. */
    waitFor(matches, timeoutMs) {
      return Promise.race([
        new Promise((resolve, reject) => {
          const waiter = { matches, resolve };
          waiter.timer = setTimeout(() => {
            const at = pending.indexOf(waiter);
            if (at !== -1) pending.splice(at, 1);
            reject(new Error(`${name} did not answer within ${timeoutMs} ms`));
          }, timeoutMs);
          pending.push(waiter);
        }),
        exited.then(({ code, signal }) => {
          throw new Error(
            `${name} exited (${signal === null ? `code ${code}` : `signal ${signal}`}) before it was ready`,
          );
        }),
      ]);
    },
  };
};

/** The whole child tree is ours to clean up; on Windows the supervisor's own
 * children (postgres) are not reached by killing the supervisor alone. */
const killTree = async (spawned) => {
  if (spawned.exitCode !== null || spawned.signalCode !== null) return;
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/pid", String(spawned.pid), "/f", "/t"], {
      stdio: "ignore",
    });
    await new Promise((resolve) => killer.once("exit", resolve));
  } else {
    spawned.kill("SIGTERM");
    await Promise.race([
      new Promise((resolve) => spawned.once("exit", resolve)),
      new Promise((resolve) => setTimeout(resolve, 5_000)),
    ]);
    if (spawned.exitCode === null && spawned.signalCode === null) spawned.kill("SIGKILL");
  }
};

let startedDatabase = false;

/** An exited child's remaining output, bounded so a wedged pipe cannot hang the
 * teardown. A child that is still running has nothing to drain. */
const drainChild = async (child) => {
  if (child.spawned.exitCode === null && child.spawned.signalCode === null) return;
  await Promise.race([
    child.drained,
    new Promise((resolve) => {
      const timer = setTimeout(resolve, DRAIN_TIMEOUT_MS);
      timer.unref?.();
    }),
  ]);
};

const stopAll = async (reason, code) => {
  if (shuttingDown) return;
  shuttingDown = true;
  // The refusal is only knowable from the child's own output, and `exit` fires
  // before that output has all arrived — so the cause is settled before anything
  // is said about it.
  await Promise.all(children.map(drainChild));
  dev(reason);
  if (code !== 0 && seedRefusedStoredPassword && !remedyPrinted) {
    remedyPrinted = true;
    dev(SEED_PASSWORD_REMEDY);
  }
  const order = [...children].reverse();
  for (const child of order) {
    if (child.name === "database" && startedDatabase) {
      // `down` stops the server by the pid in the data directory — the
      // graceful mechanism live-db.mjs documents; the supervisor is reaped
      // afterwards either way.
      await new Promise((resolve) => {
        const stopper = spawn(process.execPath, ["scripts/live-db.mjs", "down"], {
          cwd: ROOT,
          stdio: "inherit",
        });
        stopper.once("exit", resolve);
      });
    }
    await killTree(child.spawned);
    // Wait for the reap before exiting: `process.exit` with an open pipe to a
    // dying child is what trips the libuv assertion on Windows.
    await child.exited;
    await drainChild(child);
  }
  process.exit(code);
};

const generateSecret = () => randomBytes(24).toString("base64url");

const headCommit = () => {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return undefined;
  }
};

// The front door a person looks at is `apps/web/dist`: the API is the API and the
// BFF only serves that bundle. Nothing on this path builds it, so a tree edited
// after the last build renders the OLD pages — on 2026-11-07 the stack served a
// studio page whose fixture commit `299fbaaf` a test already forbade, because
// `dist` was one commit behind the source. Say so instead of letting it happen
// silently; never rebuild behind the person's back.
const newestMtime = (target) => {
  let newest = 0;
  let entries;
  try {
    entries = readdirSync(target, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path.join(target, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestMtime(full));
    else newest = Math.max(newest, statSync(full).mtimeMs);
  }
  return newest;
};

const frontDoorState = () => {
  let built;
  try {
    built = statSync(path.join(ROOT, "apps/web/dist/index.html")).mtimeMs;
  } catch {
    return "missing";
  }
  const newest = Math.max(
    newestMtime(path.join(ROOT, "design/studio/src")),
    newestMtime(path.join(ROOT, "apps/web/src")),
    statSync(path.join(ROOT, "apps/web/index.html")).mtimeMs,
  );
  return newest > built ? "stale" : "current";
};

const REBUILD_FRONT_DOOR = "cd apps/web && node node_modules/vite/bin/vite.js build";

const runDev = async () => {
  // 0. is the front door the tree's front door? A stack that serves an older
  // bundle is worse than one that fails: it looks right.
  const frontDoor = frontDoorState();
  if (frontDoor === "missing") {
    dev(`warning: no front-door bundle in apps/web/dist — build it with: ${REBUILD_FRONT_DOOR}`);
  } else if (frontDoor === "stale") {
    dev(`warning: the front-door bundle is older than design/studio/src, so the pages you see are not this tree — rebuild with: ${REBUILD_FRONT_DOOR}`);
  }

  // 1. the database. `up` prints exactly one `DATABASE_URL=…` line and then
  // supervises the server in the foreground; the line is parsed, not echoed.
  dev("starting the embedded database (a first run initialises the cluster)...");
  const db = await startChild(
    "database",
    ["scripts/live-db.mjs", "up"],
    {},
    {
      swallow: [/^DATABASE_URL=/],
    },
  );
  startedDatabase = true;
  const databaseUrl = await db.waitFor(
    (line) => (line.startsWith("DATABASE_URL=") ? line.slice("DATABASE_URL=".length) : undefined),
    DB_TIMEOUT_MS,
  );

  // 2. the API with the dev seed. The seed is idempotent: a second run reuses
  // the account, workspace, session and lane the first created and prints the
  // same ids — but only while the base commit it is handed (`headCommit()`
  // below) is the one the stored session was opened at. When HEAD has moved the
  // seed opens a fresh session and lane at the new base, because a lane started
  // from the old one is refused by the bridge as `stale_base` (Task 3c).
  //
  // Password, option (b) of the Task 3b brief — keep, never rotate: the seed
  // refuses to reuse an account whose password does not open it, so the only
  // password that works against this cluster is the one the run that CREATED
  // the account wrote here. Read it back and pass it again; generate a new one
  // only when the file is absent or unparseable. The seed proves whatever it is
  // given by signing in with it, and this run records it only after that proof —
  // so a person who deleted the file gets a refusal and a file that still holds
  // nothing, never a fresh secret written over the record of the real one
  // (Task 3c). No secret reaches stdout either way (AGENTS.md §5.3).
  dev("starting the api (a first run applies every migration)...");
  const stored = await readFile(path.join(ROOT, CREDENTIALS_FILE), "utf8").catch(() => undefined);
  const seedPassword = stored?.match(/with password (\S+)/)?.[1] ?? generateSecret();
  const commit = headCommit();
  const api = await startChild(
    "api",
    ["apps/api/src/main.ts"],
    {
      PORT: String(API_PORT),
      DATABASE_URL: databaseUrl,
      // The auth routes answer "not available" without a >=32-char key, and a
      // person who cannot sign in has no product to look at.
      CODEHAVEN_AUTH_HMAC_KEY: randomBytes(48).toString("base64url"),
      // The same key signs realtime tickets AND lane capabilities, so without
      // it every one of I7's four message routes answers `unsupported` — a
      // stack that can start a lane but cannot give that lane its messaging
      // tools. Generated per run, never printed: a fixed default key would
      // make every capability forgeable, and a secret in a log is not a secret.
      CODEHAVEN_REALTIME_SECRET: randomBytes(48).toString("base64url"),
      CODEHAVEN_DEV_SEED: "1",
      CODEHAVEN_DEV_SEED_PASSWORD: seedPassword,
      ...(commit === undefined ? {} : { CODEHAVEN_DEV_SEED_BASE_COMMIT: commit }),
    },
    { swallow: [/codehaven development seed: workspace/] },
  );
  const ids = await api.waitFor(
    (line) => line.match(/workspace (\S+) session (\S+) lane (\S+)/)?.slice(1),
    API_TIMEOUT_MS,
  );
  await api.waitFor((line) => (line.includes("listening on") ? true : undefined), API_TIMEOUT_MS);

  // The API is up, which means the seed signed in with this password — the
  // proof that it opens the account. Only now is it worth recording: written
  // earlier (as it was until Task 3c) a refused run left a password in the file
  // that signs in nowhere, on top of the one that did.
  await mkdir(path.join(ROOT, ".local"), { recursive: true });
  await writeFile(
    path.join(ROOT, CREDENTIALS_FILE),
    `sign in at ${FRONT_DOOR}/sign-in as ${SEED_EMAIL} with password ${seedPassword}\n`,
    "utf8",
  );

  // 3. the BFF, pointed at that API.
  dev("starting the bff...");
  const bff = await startChild("bff", ["apps/bff/src/main.ts"], {
    BFF_ORIGIN: FRONT_DOOR,
    BFF_PORT: String(BFF_PORT),
    API_ORIGIN,
  });
  await bff.waitFor((line) => (line.includes("listening on") ? true : undefined), BFF_TIMEOUT_MS);

  // The three things the brief allows, and nothing else.
  dev(`front door: ${FRONT_DOOR}`);
  dev(`sign in as: ${SEED_EMAIL} (password in ${CREDENTIALS_FILE})`);
  dev(`workspace ${ids[0]} session ${ids[1]} lane ${ids[2]}`);
  dev("Ctrl-C stops everything this started, including the database.");
};

// ---------------------------------------------------------------------------
// entry
// ---------------------------------------------------------------------------

process.on("SIGINT", () => void stopAll("interrupted — stopping the stack", 0));
process.on("SIGTERM", () => void stopAll("terminated — stopping the stack", 0));

if (process.argv.includes("--check")) {
  await runCheck();
} else if (process.argv.length > 2) {
  dev("usage: node scripts/dev.mjs [--check]");
  process.exit(1);
} else {
  await runDev().catch((error) => {
    void die(`the stack did not come up: ${error instanceof Error ? error.message : error}`);
  });
}
