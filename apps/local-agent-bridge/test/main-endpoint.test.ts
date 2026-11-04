import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { BRIDGE_SESSION_FILE_NAME } from "@codehaven/contracts";
import { bridgeEndpoint, isNamedPipe } from "../src/endpoint.ts";
import { privateRoot } from "./platform-privacy.ts";

const MAIN = path.join(import.meta.dirname, "../src/main.ts");
const WORKSPACE = path.join(import.meta.dirname, "../..", "..");

interface BridgeRun {
  code: number | null;
  stdout: string;
  stderr: string;
  child: ChildProcess;
}

/**
 * Start a bridge on `sessionDir` and resolve with its stdout once it prints, or it exits.
 *
 * The kill is registered when the child is spawned, not when the promise resolves: an
 * assertion that throws, or a bridge that never prints, must not leave a live bridge
 * serving after the test ends.
 */
const start = (t: TestContext, sessionDir: string): Promise<BridgeRun> =>
  new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["--experimental-strip-types", "--no-warnings", MAIN, "--session-dir", sessionDir,
       "--workspace", WORKSPACE],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    t.after(() => {
      child.kill("SIGKILL");
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const settle = (code: number | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolve({ code, stdout, stderr, child });
    };
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      // A bridge that binds prints its session file and then serves: it never exits on its own,
      // so the print is the start it reports. Code 0 means "up", the close's code means "it left".
      if (stdout.includes("\n")) {
        settle(0);
      }
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("close", (code) => settle(code));
  });

/** Stop the bridge and wait for it to leave: the child's close event is the condition, not a timer. */
const stop = async (child: ChildProcess): Promise<void> => {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const closed = new Promise<void>((resolve) => {
    child.once("close", () => resolve());
  });
  child.kill("SIGTERM");
  await closed;
};

test("the bridge binds the address its own rule names, and a second bridge refuses its place", async (t) => {
  // Both cases write a real session file, so their base sits under the root the platform restricts
  // to this user rather than under the shared temp directory.
  const sessionDir = mkdtempSync(path.join(privateRoot(), "codehaven-main-endpoint-"));
  t.after(() => {
    rmSync(sessionDir, { recursive: true, force: true });
  });

  const first = start(t, sessionDir);
  // The session file appears only after the listen succeeds, so waiting for it is the condition.
  const deadline = Date.now() + 20_000;
  while (!existsSessionFile(sessionDir) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const bridge = await first;
  assert.equal(bridge.code, 0, bridge.stderr);

  const session = JSON.parse(
    readFileSync(path.join(sessionDir, BRIDGE_SESSION_FILE_NAME), "utf8"),
  ) as { socketPath: string };
  assert.equal(session.socketPath, bridgeEndpoint(sessionDir));
  assert.equal(
    isNamedPipe(session.socketPath),
    process.platform === "win32",
    "the address the bridge wrote is the one its rule names for this platform",
  );

  // The same directory, a second process: the address is taken, so this must refuse.
  const second = await start(t, sessionDir);
  assert.notEqual(second.code, 0);
  assert.match(second.stderr, /another bridge is already listening/);
  // The live bridge is still live: refusing must not have removed its address.
  assert.equal(existsSessionFile(sessionDir), true);
  await stop(bridge.child);
});

test("a first run creates the session directory before it names the address", async (t) => {
  // The case the named-pipe address exists for: a fresh machine, where `--session-dir`
  // names a directory that does not exist yet. The default address is a hash of the
  // directory's real path, so computing it before the directory exists threw ENOENT
  // and the first run died at startup.
  const parent = mkdtempSync(path.join(privateRoot(), "codehaven-main-fresh-"));
  const sessionDir = path.join(parent, "first-run");
  t.after(() => {
    rmSync(parent, { recursive: true, force: true });
  });

  const run = await start(t, sessionDir);
  assert.equal(run.code, 0, run.stderr);
  const session = JSON.parse(
    readFileSync(path.join(sessionDir, BRIDGE_SESSION_FILE_NAME), "utf8"),
  ) as { socketPath: string };
  assert.equal(session.socketPath, bridgeEndpoint(sessionDir));
  await stop(run.child);
});

const existsSessionFile = (sessionDir: string): boolean => {
  try {
    readFileSync(path.join(sessionDir, BRIDGE_SESSION_FILE_NAME), "utf8");
    return true;
  } catch {
    return false;
  }
};
