import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { createLogger } from "@codehaven/contracts";
import { createAgentProcessPort } from "../src/agent-process.ts";
import { ProcessRegistry } from "../src/process-registry.ts";

const env = { PATH: process.env.PATH ?? "" };

const workspace = (t: TestContext): string => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-agent-process-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  mkdirSync(directory, { recursive: true });
  return directory;
};

const collect = async (output: AsyncIterable<string>): Promise<string> => {
  let result = "";
  for await (const chunk of output) result += chunk;
  return result;
};

const portFor = (t: TestContext) => {
  const registry = new ProcessRegistry();
  t.after(() => registry.terminateAll());
  return createAgentProcessPort({ registry, logger: createLogger(() => {}) });
};

test("writes lines to stdin and delivers stdout in order", async (t) => {
  const port = portFor(t);
  const agent = await port.launch({
    executable: process.execPath,
    args: [
      "-e",
      'let input=""; process.stdin.setEncoding("utf8"); process.stdin.on("data", (chunk) => { input += chunk; if (input.includes("second\\n")) { process.stdout.write(input); process.exit(0); } });',
    ],
    cwd: workspace(t),
    env,
  });

  const output = collect(agent.stdout);
  await agent.writeLine("first");
  await agent.writeLine("second");

  assert.equal(await output, "first\nsecond\n");
  assert.deepEqual(await agent.wait(), { exitCode: 0, signal: null });
});

test("closes stdin through the registry, and closing it twice is not an error", async (t) => {
  const port = portFor(t);
  const child = await port.launch({
    executable: process.execPath,
    args: [
      "-e",
      'process.stdin.on("end", () => process.stdout.write("eof\\n")); process.stdin.resume();',
    ],
    cwd: workspace(t),
    env,
  });

  const output = collect(child.stdout);
  await child.endInput();
  // The pipe is already ended: the second close is the outcome asked for again.
  await child.endInput();

  assert.equal(await output, "eof\n");
  assert.deepEqual(await child.wait(), { exitCode: 0, signal: null });
});

test("preserves EOF and exit status", async (t) => {
  const port = portFor(t);
  const child = await port.launch({
    executable: process.execPath,
    args: ["-e", 'process.stdout.write("one\\ntwo\\n"); process.exit(7);'],
    cwd: workspace(t),
    env,
  });

  assert.equal(await collect(child.stdout), "one\ntwo\n");
  assert.deepEqual(await child.wait(), { exitCode: 7, signal: null });
});

test("passes the declared environment and suppresses stderr", async (t) => {
  const leaked = "CODEHAVEN_BRIDGE_SECRET";
  const previous = process.env[leaked];
  process.env[leaked] = "must-not-reach-the-child";
  t.after(() => {
    if (previous === undefined) delete process.env[leaked];
    else process.env[leaked] = previous;
  });
  const port = portFor(t);
  const child = await port.launch({
    executable: process.execPath,
    args: [
      "-e",
      'process.stderr.write("stderr-secret"); process.stdout.write(JSON.stringify(process.env));',
    ],
    cwd: workspace(t),
    env: { ...env, CODEHAVEN_TEST_VALUE: "declared" },
  });

  const received = JSON.parse(await collect(child.stdout)) as Record<string, string>;
  assert.equal(received.CODEHAVEN_TEST_VALUE, "declared");
  assert.equal(received.CODEHAVEN_BRIDGE_SECRET, undefined);
  assert.deepEqual(await child.wait(), { exitCode: 0, signal: null });
});

test("does not interpret shell metacharacters in arguments", async (t) => {
  const port = portFor(t);
  const child = await port.launch({
    executable: process.execPath,
    args: [
      "-e",
      "process.stdout.write(process.argv[1] ?? '')",
      "$(touch should-not-exist); literal",
    ],
    cwd: workspace(t),
    env,
  });

  assert.equal(await collect(child.stdout), "$(touch should-not-exist); literal");
  assert.deepEqual(await child.wait(), { exitCode: 0, signal: null });
});

test("stops a running child using the registry termination behavior", async (t) => {
  const port = portFor(t);
  const child = await port.launch({
    executable: process.execPath,
    args: ["-e", "setTimeout(() => {}, 60000)"],
    cwd: workspace(t),
    env,
  });

  const stopped = await child.stop();
  assert.ok(stopped.exitCode !== null || stopped.signal !== null);
});

test("the registry escalates an interactive child from SIGTERM to SIGKILL", async (t) => {
  const registry = new ProcessRegistry();
  t.after(() => registry.terminateAll());
  const child = registry.launchInteractive({
    executable: process.execPath,
    args: [
      "-e",
      'process.on("SIGTERM", () => {}); process.stdout.write("ready\\n"); setTimeout(() => {}, 60000);',
    ],
    cwd: workspace(t),
    env,
    logger: createLogger(() => {}),
  });
  await registry.waitForSpawn(child.processId);
  const output = child.stdout[Symbol.asyncIterator]();
  assert.equal((await output.next()).value, "ready\n");

  const stopped = await registry.stop(child.processId, 50);
  assert.equal(stopped.signal, "SIGKILL");
  assert.equal((await child.wait()).signal, "SIGKILL");
});

test("refuses spawn failures without exposing the executable", async (t) => {
  const port = portFor(t);
  const executable = path.join(workspace(t), "missing-provider-secret");

  await assert.rejects(
    port.launch({ executable, args: [], cwd: workspace(t), env }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes(executable), false);
      assert.equal(error.message.includes("secret"), false);
      return true;
    },
  );
});
