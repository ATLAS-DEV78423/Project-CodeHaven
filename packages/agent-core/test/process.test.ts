import assert from "node:assert/strict";
import test from "node:test";
import type { AgentProcess, AgentProcessLaunch, AgentProcessPort } from "../src/process.ts";

const processFor = (lines: readonly string[]): AgentProcess => ({
  stdout: {
    async *[Symbol.asyncIterator]() {
      yield* lines;
    },
  },
  writeLine: async () => undefined,
  endInput: async () => undefined,
  wait: async () => ({ exitCode: 0, signal: null }),
  stop: async () => ({ exitCode: null, signal: "SIGTERM" }),
});

test("the provider-neutral process port carries an explicit launch and line transport", async () => {
  const launches: AgentProcessLaunch[] = [];
  const port: AgentProcessPort = {
    launch: async (launch) => {
      launches.push(launch);
      return processFor(["one", "two"]);
    },
  };

  const process = await port.launch({
    executable: "/opt/opencode.exe",
    args: ["acp"],
    cwd: "/workspace",
    env: {},
  });

  assert.deepEqual(launches, [
    { executable: "/opt/opencode.exe", args: ["acp"], cwd: "/workspace", env: {} },
  ]);
  assert.deepEqual(
    await (async () => {
      const result: string[] = [];
      for await (const line of process.stdout) result.push(line);
      return result;
    })(),
    ["one", "two"],
  );
  assert.deepEqual(await process.stop(), { exitCode: null, signal: "SIGTERM" });
});
