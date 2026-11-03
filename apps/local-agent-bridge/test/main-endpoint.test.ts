import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { BRIDGE_SESSION_FILE_NAME } from "@codehaven/contracts";
import { bridgeEndpoint, isNamedPipe } from "../src/endpoint.ts";

const MAIN = path.join(import.meta.dirname, "../src/main.ts");
const WORKSPACE = path.join(import.meta.dirname, "../..", "..");

/** Start a bridge on `sessionDir` and resolve with its stdout once it prints, or it exits. */
const start =
  (sessionDir: string): Promise<{ code: number | null; stdout: string; stderr: string }> =>
    new Promise((resolve) => {
      const child = spawn(
        process.execPath,
        ["--experimental-strip-types", "--no-warnings", MAIN, "--session-dir", sessionDir,
         "--workspace", WORKSPACE],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let stdout = "";
      let stderr = "";
      let settled = false;
      const settle = (code: number | null): void => {
        if (settled) {
          return;
        }
        settled = true;
        resolve({ code, stdout, stderr });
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

/** Kill the bridge whose session file is in `sessionDir`, so the suite leaves nothing behind. */
const stop = async (sessionDir: string): Promise<void> => {
  const session = JSON.parse(
    readFileSync(path.join(sessionDir, BRIDGE_SESSION_FILE_NAME), "utf8"),
  ) as { pid: number };
  await new Promise<void>((resolve) => {
    process.once("exit", () => resolve());
    try {
      process.kill(session.pid, "SIGTERM");
    } catch {
      resolve();
    }
    setTimeout(resolve, 2_000);
  });
};

test("the bridge binds the address its own rule names, and a second bridge refuses its place", async (t) => {
  const sessionDir = mkdtempSync(path.join(tmpdir(), "codehaven-main-endpoint-"));
  t.after(() => {
    rmSync(sessionDir, { recursive: true, force: true });
  });

  const first = start(sessionDir);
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
  const second = await start(sessionDir);
  assert.notEqual(second.code, 0);
  assert.match(second.stderr, /another bridge is already listening/);
  // The live bridge is still live: refusing must not have removed its address.
  assert.equal(existsSessionFile(sessionDir), true);
  await stop(sessionDir);
});

const existsSessionFile = (sessionDir: string): boolean => {
  try {
    readFileSync(path.join(sessionDir, BRIDGE_SESSION_FILE_NAME), "utf8");
    return true;
  } catch {
    return false;
  }
};
