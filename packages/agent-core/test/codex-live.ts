import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { type AgentEvent, agentEventSchema, createLogger } from "@codehaven/contracts";
import { createAgentProcessPort } from "../../../apps/local-agent-bridge/src/agent-process.ts";
import { ProcessRegistry } from "../../../apps/local-agent-bridge/src/process-registry.ts";
import { createCodexAdapter, resolveCodexExecutable } from "../src/codex.ts";
import type { AgentProcessLaunch, AgentProcessPort } from "../src/process.ts";

/**
 * The deliberate probe, NOT part of the default suite.
 *
 *   node --test packages/agent-core/test/codex-live.ts
 *
 * It spends the credentials of whoever runs it, one small turn per run. A
 * `codex exec` model call has never been made from this repository, which is
 * what `docs/compatibility/codex-cli.md` calls "documented, not observed" —
 * this file is the thing that turns one into the other.
 */

const LANE_ID = "66666666-6666-4666-8666-666666666666" as never;
const LIVE_TIMEOUT_MS = 180_000;

/** The child's whole environment, picked by name. Nothing else is passed. */
const declaredEnv = (): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const name of ["HOME", "PATH", "USER", "CODEX_HOME", "CODEX_API_KEY"]) {
    const value = process.env[name];
    if (value !== undefined && value !== "") result[name] = value;
  }
  return result;
};

/**
 * A Git repository, because Codex refuses to run outside one.
 *
 * The adapter deliberately does not pass `--skip-git-repo-check`: the lane's
 * workspace is a worktree, and overriding the provider's own guard is the
 * caller's decision.
 */
const workspace = (t: TestContext): string => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-codex-live-"));
  execFileSync("git", ["init", "--quiet"], { cwd: directory });
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
};

const withTimeout = async <T>(promise: Promise<T>, message: string): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), LIVE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

const collectEvents = async (events: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> => {
  const result: AgentEvent[] = [];
  for await (const event of events) result.push(event);
  return result;
};

/** The real binary, or a failure — a missing prerequisite is never a skip. */
const requireExecutable = (): string => {
  const executable = resolveCodexExecutable({
    platform: process.platform,
    env: process.env,
    ...(process.env.CODEHAVEN_CODEX_EXECUTABLE === undefined
      ? {}
      : { executablePath: process.env.CODEHAVEN_CODEX_EXECUTABLE }),
  });
  if (executable === undefined) {
    throw new Error(
      "Codex live prerequisite unavailable: install codex or set CODEHAVEN_CODEX_EXECUTABLE",
    );
  }
  return executable;
};

const liveAdapter = (t: TestContext) => {
  const root = workspace(t);
  const registry = new ProcessRegistry();
  t.after(() => registry.terminateAll());
  const launches: AgentProcessLaunch[] = [];
  const bridgePort = createAgentProcessPort({ registry, logger: createLogger(() => {}) });
  const processPort: AgentProcessPort = {
    launch: async (input) => {
      launches.push({ ...input, args: [...input.args], env: { ...input.env } });
      return bridgePort.launch(input);
    },
  };
  const executable = requireExecutable();
  const adapter = createCodexAdapter({
    process: processPort,
    platform: process.platform,
    executablePath: executable,
    fileExists: () => true,
    env: declaredEnv(),
  });
  return { adapter, executable, launches, root };
};

test("Codex detects its version from the installed binary", async (t) => {
  const { adapter, executable, launches } = liveAdapter(t);
  const detected = await adapter.detect();
  assert.equal(detected.available, true);
  assert.match(detected.version ?? "", /^\d+\.\d+\.\d+/);
  assert.deepEqual(launches[0]?.args, ["--version"]);
  assert.equal(launches[0]?.executable, executable);
  assert.equal((await adapter.capabilities()).providerVersion, detected.version);
});

test("Codex runs and resumes live turns, and the events carry no transcript", async (t) => {
  const { adapter, launches, root } = liveAdapter(t);

  const first = await adapter.start({
    laneId: LANE_ID,
    workspaceRoot: root,
    instructions: "Respond with the single word READY. Do not use tools.",
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  const firstEventsPromise = collectEvents(adapter.events(first.value));
  let firstEvents: AgentEvent[];
  try {
    firstEvents = await withTimeout(firstEventsPromise, "Codex did not finish the first live run");
  } catch (error) {
    await adapter.stop({ run: first.value });
    await firstEventsPromise.catch(() => undefined);
    throw error;
  }
  for (const event of firstEvents) agentEventSchema.parse(event);
  assert.equal(firstEvents[0]?.type, "session_started");
  assert.deepEqual(
    [firstEvents.at(-1)?.type, firstEvents.at(-1)?.agentState],
    ["session_finished", "completed"],
  );
  assert.equal(
    firstEvents.some((event) => event.type === "session_error"),
    false,
  );
  assert.equal(JSON.stringify(firstEvents).includes("READY"), false);

  const resumed = await adapter.start({
    laneId: LANE_ID,
    workspaceRoot: root,
    instructions: "Respond with the single word RESUMED. Do not use tools.",
    resume: { fromRunId: first.value.runId },
  });
  assert.equal(resumed.ok, true);
  if (!resumed.ok) return;
  assert.deepEqual(launches[1]?.args.slice(0, 2), ["exec", "resume"]);
  const resumedEventsPromise = collectEvents(adapter.events(resumed.value));
  let resumedEvents: AgentEvent[];
  try {
    resumedEvents = await withTimeout(
      resumedEventsPromise,
      "Codex did not finish the resumed live run",
    );
  } catch (error) {
    await adapter.stop({ run: resumed.value });
    await resumedEventsPromise.catch(() => undefined);
    throw error;
  }
  assert.equal(resumedEvents.at(-1)?.agentState, "completed");
  assert.equal(JSON.stringify([...firstEvents, ...resumedEvents]).includes("RESUMED"), false);
});

test("stopping a live Codex run terminates it and is never graceful", async (t) => {
  const { adapter, root } = liveAdapter(t);
  const started = await adapter.start({
    laneId: LANE_ID,
    workspaceRoot: root,
    instructions:
      "Write the integers from 1 to 400, one per line, with no commentary. Do not use tools.",
  });
  assert.equal(started.ok, true);
  if (!started.ok) return;

  const eventsPromise = collectEvents(adapter.events(started.value));
  // No sleep: the prompt is long enough that the process cannot have finished
  // before the signal reaches it, and the assertion below is the condition.
  const stopped = await adapter.stop({ run: started.value });
  const events = await withTimeout(eventsPromise, "Codex did not settle the stopped live run");

  assert.deepEqual(stopped, {
    ok: true,
    value: { runId: started.value.runId, state: "cancelled", graceful: false },
  });
  for (const event of events) agentEventSchema.parse(event);
  assert.equal(events.at(-1)?.type, "session_finished");
  assert.equal(events.at(-1)?.agentState, "cancelled");
});
