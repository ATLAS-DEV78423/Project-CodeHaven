import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createLogger } from "@codehaven/contracts";
import { ProcessRegistry, ProcessSpawnError } from "../src/process-registry.ts";

const logger = createLogger(() => {});

/** A child that echoes every chunk it reads on stdin back to stdout. */
const ECHO = [
  "process.stdin.setEncoding('utf8');",
  "process.stdin.on('data', (chunk) => process.stdout.write(chunk));",
].join("");

const launchEcho = () =>
  new ProcessRegistry().launchInteractive({
    executable: process.execPath,
    args: ["-e", ECHO],
    cwd: process.cwd(),
    env: { PATH: process.env.PATH ?? "" },
    logger,
  });

const readChunk = (stream: NodeJS.ReadableStream, expected: string): Promise<string> =>
  new Promise((resolve) => {
    let seen = "";
    stream.setEncoding("utf8");
    const onData = (chunk: string) => {
      seen += chunk;
      if (seen.includes(expected)) {
        stream.off("data", onData);
        resolve(seen);
      }
    };
    stream.on("data", onData);
  });

test("a line written to the child comes back on its stdout", async () => {
  const launched = launchEcho();
  const echoed = readChunk(launched.stdout, "ping");
  launched.stdin.write("ping\n");
  assert.match(await echoed, /ping/);
  launched.stdin.end();
  await launched.exited;
});

test("a child that never spawned rejects waitForSpawn and settles exited", async () => {
  const registry = new ProcessRegistry();
  const launched = registry.launchInteractive({
    executable: path.join(tmpdir(), `codehaven-missing-${randomUUID()}`),
    args: [],
    cwd: process.cwd(),
    env: {},
    logger,
  });

  await assert.rejects(registry.waitForSpawn(launched.processId), ProcessSpawnError);
  const ending = await launched.exited;
  assert.deepEqual(ending, { code: null, signal: null });
});

test("exited settles with the child's code when it ends on its own", async () => {
  const launched = launchEcho();
  launched.stdin.end();
  const ending = await launched.exited;
  assert.equal(ending.code, 0);
});

test("stop still terminates an interactively launched child", async () => {
  const registry = new ProcessRegistry();
  const launched = registry.launchInteractive({
    executable: process.execPath,
    args: ["-e", ECHO],
    cwd: process.cwd(),
    env: { PATH: process.env.PATH ?? "" },
    logger,
  });
  await registry.waitForSpawn(launched.processId);

  const stopped = await registry.stop(launched.processId);
  assert.equal(stopped.processId, launched.processId);
  assert.equal(registry.has(launched.processId), false);
});
