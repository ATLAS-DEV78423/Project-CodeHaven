import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

/**
 * `scripts/dev.mjs` — the password file and the refusal (Task 3c).
 *
 * Two properties of the dev stack's own script, both from the brief:
 *
 * 1. **`.local/dev-credentials.txt` is written only after the API came up with
 *    that password.** The seed signing in IS the proof (Task 3b's reuse path),
 *    so a run that is refused must leave the file exactly as it found it —
 *    including leaving it absent. Writing first, as the script did, records a
 *    password that opens nothing over the top of the one that does.
 * 2. **A refusal says what to do, once, and does not try again.** Five refusals
 *    lock the credential for the sign-in window
 *    (`apps/api/src/credentials/accounts.ts:327-333` checks the lock before the
 *    hash), so a retry costs another failed attempt, and the remedy line is the
 *    only thing that tells a person why the correct password was refused.
 *
 * HOW IT RUNS THE REAL SCRIPT: `dev.mjs` resolves every path from its own
 * location (`ROOT = dirname(script)/..`), so the test copies the CURRENT source
 * into a throwaway tree and stands a two-file stub where `live-db.mjs`,
 * `apps/api/src/main.ts` and `apps/bff/src/main.ts` would be. Nothing binds a
 * port: the stubs print the lines `dev.mjs` waits for. This is the only way the
 * sequencing is observable on a machine that cannot bring the real stack up
 * (the embedded cluster's port is held by another checkout), and it exercises
 * the script's actual control flow, not a re-implementation of it.
 *
 * No password is ever asserted by value: the comparisons are boolean-valued, so
 * a failure message carries the passphrase nowhere (AGENTS.md §5.3).
 */

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const CREDENTIALS_FILE = path.join(".local", "dev-credentials.txt");

/** How long a stub-driven stack takes to come up is milliseconds; this is the
 * ceiling for "it never did", so a broken script fails instead of hanging. */
const RUN_TIMEOUT_MS = 30_000;

const PASSWORD_IN_FILE = /with password (\S+)/;

const DEV_SCRIPT_SOURCE = await readFile(path.join(REPO_ROOT, "scripts/dev.mjs"), "utf8");
const LIVE_DB_SOURCE = await readFile(path.join(REPO_ROOT, "scripts/live-db.mjs"), "utf8");

/** The commands `live-db.mjs` actually accepts, read from its own dispatch. */
const LIVE_DB_COMMANDS = [...LIVE_DB_SOURCE.matchAll(/command === "(\w+)"/g)].map(
  (match) => match[1] as string,
);

// The `up` branch supervises in the foreground exactly like the real script, so
// `dev.mjs`'s teardown path (which runs `down` by hand) is exercised too.
const LIVE_DB_STUB = `import { appendFile } from "node:fs/promises";
import path from "node:path";
const log = (line) => appendFile(path.resolve(import.meta.dirname, "..", "stub-events.log"), line + "\\n");
if (process.argv[2] === "up") {
  await log("db up");
  process.stdout.write("DATABASE_URL=postgres://stub:stub@127.0.0.1:55499/stub\\n");
  process.stdout.write("serving on 127.0.0.1:55499 (stub)\\n");
  setInterval(() => {}, 1000);
} else {
  await log("db down");
  process.stdout.write("stopped (stub)\\n");
}
`;

// The API stub is the child `dev.mjs` drives. It records the password it was
// handed in a FILE (never on stdout — §5.3) and whether the credentials file
// existed at the moment it printed the seed's line, which is the ordering the
// first test asserts.
const API_STUB = `import { appendFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "..", "..", "..");
const log = (line) => appendFile(path.join(root, "stub-events.log"), line + "\\n");
const password = process.env.CODEHAVEN_DEV_SEED_PASSWORD ?? "(absent)";
const baseCommit = process.env.CODEHAVEN_DEV_SEED_BASE_COMMIT ?? "(absent)";
await log("api start password=" + password + " base=" + baseCommit);
if (process.env.STUB_MODE === "mismatch") {
  process.stderr.write(
    "the api did not start: Error: the development seed found the account already registered and " +
      "the supplied password does not open it: seed-credential-mismatch\\n",
  );
  process.exit(1);
}
await log("api seed-line credentials-file=" + (existsSync(path.join(root, ".local", "dev-credentials.txt")) ? "present" : "absent"));
process.stdout.write("codehaven development seed: workspace 11111111-1111-4111-8111-111111111111 session 22222222-2222-4222-8222-222222222222 lane 33333333-3333-4333-8333-333333333333\\n");
process.stdout.write("codehaven api listening on http://127.0.0.1:8080\\n");
setInterval(() => {}, 1000);
`;

const BFF_STUB = `process.stdout.write("codehaven bff listening on http://127.0.0.1:4300\\n");
setInterval(() => {}, 1000);
`;

type StackRun = {
  readonly dir: string;
  readonly child: ChildProcess;
  /** Everything the script wrote to stdout or stderr, as one string. */
  readonly output: () => string;
  readonly exit: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  /** The stubs' event log — who was started, and with what, once per start. */
  readonly events: () => Promise<string>;
  readonly stop: () => Promise<void>;
};

const live = new Set<StackRun>();

const startStack = async (mode: "ok" | "mismatch", credentials?: string): Promise<StackRun> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "codehaven-dev-"));
  await mkdir(path.join(dir, "scripts"), { recursive: true });
  await mkdir(path.join(dir, "apps", "api", "src"), { recursive: true });
  await mkdir(path.join(dir, "apps", "bff", "src"), { recursive: true });
  await writeFile(path.join(dir, "scripts", "dev.mjs"), DEV_SCRIPT_SOURCE, "utf8");
  await writeFile(path.join(dir, "scripts", "live-db.mjs"), LIVE_DB_STUB, "utf8");
  await writeFile(path.join(dir, "apps", "api", "src", "main.ts"), API_STUB, "utf8");
  await writeFile(path.join(dir, "apps", "bff", "src", "main.ts"), BFF_STUB, "utf8");
  if (credentials !== undefined) {
    await mkdir(path.join(dir, ".local"), { recursive: true });
    await writeFile(path.join(dir, CREDENTIALS_FILE), credentials, "utf8");
  }

  const child = spawn(process.execPath, [path.join(dir, "scripts", "dev.mjs")], {
    cwd: dir,
    env: { ...process.env, STUB_MODE: mode },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream?.setEncoding("utf8");
    stream?.on("data", (chunk: string) => {
      output += chunk;
    });
  }
  const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });

  const run: StackRun = {
    dir,
    child,
    output: () => output,
    exit,
    events: async () => {
      try {
        return await readFile(path.join(dir, "stub-events.log"), "utf8");
      } catch {
        return "";
      }
    },
    stop: async () => {
      if (child.exitCode === null && child.signalCode === null) {
        if (process.platform === "win32") {
          const killer = spawn("taskkill", ["/pid", String(child.pid), "/f", "/t"], {
            stdio: "ignore",
          });
          await new Promise((resolve) => killer.once("exit", resolve));
        } else {
          child.kill("SIGTERM");
          await Promise.race([exit, new Promise((resolve) => setTimeout(resolve, 5_000))]);
          if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        }
      }
      await exit;
      live.delete(run);
    },
  };
  live.add(run);
  return run;
};

after(async () => {
  for (const run of [...live]) {
    await run.stop();
  }
});

/** Wait for the condition the assertion checks — never a fixed sleep (§5.4). */
const waitFor = async (check: () => boolean, what: string): Promise<void> => {
  const deadline = Date.now() + RUN_TIMEOUT_MS;
  while (!check()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out after ${RUN_TIMEOUT_MS} ms waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

const passwordIn = (text: string): string | undefined => text.match(PASSWORD_IN_FILE)?.[1];

const apiStarts = (events: string): readonly string[] =>
  events
    .split("\n")
    .filter((line) => line.startsWith("api start password="))
    .map((line) => line.slice("api start password=".length).split(" ")[0] as string);

/** One refusal run, shared by the two tests that read its outcome. */
let refusal: Promise<StackRun> | undefined;
const refused = (): Promise<StackRun> => {
  refusal ??= startStack("mismatch");
  return refusal;
};

test("a stack that comes up writes the password the seed was proved with, after the proof", async () => {
  const run = await startStack("ok");
  try {
    // The last line the script prints when the whole stack is up.
    await waitFor(
      () => run.output().includes("Ctrl-C stops everything"),
      "the stack to report itself up",
    );

    const written = await readFile(path.join(run.dir, CREDENTIALS_FILE), "utf8");
    const filePassword = passwordIn(written);
    assert.ok(filePassword !== undefined, "the credentials file names no password");

    // What the api child was actually started with is the same password — the
    // file records the credential that opens this cluster, not a fresh one.
    const starts = apiStarts(await run.events());
    assert.equal(starts.length, 1);
    assert.equal(starts[0] === filePassword, true);

    // And at the moment the seed line was printed the file was NOT yet there:
    // the record follows the proof instead of preceding it.
    assert.equal(
      (await run.events()).includes("api seed-line credentials-file=absent"),
      true,
      "the credentials file was written before the api came up",
    );

    // §5.3: the password goes to the file and the child's environment, never to
    // the console.
    assert.equal(run.output().includes(filePassword), false);
  } finally {
    await run.stop();
  }
});

test("a stored password is read back and handed to the seed, and the file keeps it", async () => {
  const storedPassword = "stored-passphrase-for-this-test";
  const run = await startStack(
    "ok",
    `sign in at http://127.0.0.1:4300/sign-in as dev@codehaven.local with password ${storedPassword}\n`,
  );
  try {
    await waitFor(
      () => run.output().includes("Ctrl-C stops everything"),
      "the stack to report itself up",
    );

    // Reuse, not rotation: the seed is started with the stored value.
    const starts = apiStarts(await run.events());
    assert.equal(starts.length, 1);
    assert.equal(starts[0] === storedPassword, true);

    const written = await readFile(path.join(run.dir, CREDENTIALS_FILE), "utf8");
    const filePassword = passwordIn(written);
    assert.equal(filePassword === storedPassword, true);
    assert.equal(run.output().includes(storedPassword), false);
  } finally {
    await run.stop();
  }
});

test("a refusal leaves the credentials file exactly as it was — absent", async () => {
  const run = await refused();
  const { code, signal } = await run.exit;

  // The stack dies: a half-started product is not a product.
  assert.equal(signal, null);
  assert.notEqual(code, 0);

  // The headline: nothing was recorded. The old order wrote the generated
  // password first and then refused, destroying the file that held the one that
  // works.
  assert.equal(existsSync(path.join(run.dir, CREDENTIALS_FILE)), false);

  // The cause is still readable — the child's own refusal, forwarded.
  assert.equal(run.output().includes("seed-credential-mismatch"), true);

  // And the password the refused run generated reached no output (§5.3).
  const starts = apiStarts(await run.events());
  assert.equal(starts.length, 1);
  assert.equal(run.output().includes(starts[0] as string), false);
});

test("a refusal says what to do once, names only commands that exist, and does not retry", async () => {
  const run = await refused();
  await run.exit;

  const remedyLine = run
    .output()
    .split("\n")
    .find((line) => line.includes("dev-credentials.txt") && line.includes("restore"));
  assert.ok(remedyLine !== undefined, `no remedy line in:\n${run.output()}`);

  // Once — a wall of the same sentence is as unreadable as no sentence, and a
  // second attempt would cost another failed sign-in against the throttle.
  const remedyCount = run
    .output()
    .split("\n")
    .filter((line) => line === remedyLine).length;
  assert.equal(remedyCount, 1);

  // Every command the remedy names has to exist. `live-db.mjs` accepts `up` and
  // `down` only, and `down` keeps `.local/postgres` — so a remedy that promised
  // a reset would send a person looking for a command that is not there.
  const named = [...remedyLine.matchAll(/live-db\.mjs (\w+)/g)].map((match) => match[1] as string);
  assert.ok(named.length > 0, "the remedy names no database command at all");
  for (const command of named) {
    assert.equal(LIVE_DB_COMMANDS.includes(command), true, `live-db.mjs has no "${command}"`);
  }
  assert.deepEqual(
    [...LIVE_DB_COMMANDS].sort(),
    ["down", "up"],
    "the parse of live-db.mjs's own dispatch changed — this check would go vacuous",
  );

  // No retry: the seed was asked for exactly once, ever.
  assert.equal(apiStarts(await run.events()).length, 1);
});
