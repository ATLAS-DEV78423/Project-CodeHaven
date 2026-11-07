import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { type AgentEvent, agentEventSchema, createLogger } from "@codehaven/contracts";
import { createAgentProcessPort } from "../../../apps/local-agent-bridge/src/agent-process.ts";
import { ProcessRegistry } from "../../../apps/local-agent-bridge/src/process-registry.ts";
import { createOpenCodeAdapter, resolveOpenCodeExecutable } from "../src/opencode.ts";
import type { AgentProcessLaunch, AgentProcessPort } from "../src/process.ts";

const LANE_ID = "66666666-6666-4666-8666-666666666666" as never;
const LIVE_TIMEOUT_MS = 120_000;

const workspace = (t: TestContext): string => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-opencode-live-"));
  // The removal waits for the condition it checks: the directory becoming
  // removable. OpenCode's own backend outlives the process the registry
  // stopped by a moment, and Windows refuses to remove a directory a live
  // process still holds. The retry is the platform's, and the removal still
  // fails loudly when the directory never becomes removable.
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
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

const assertSuccessfulRun = (events: readonly AgentEvent[]): void => {
  for (const event of events) agentEventSchema.parse(event);
  assert.equal(events[0]?.type, "session_started");
  assert.equal(events.at(-1)?.type, "session_finished");
  assert.equal(events.at(-1)?.agentState, "completed");
  assert.equal(
    events.some((event) => event.type === "session_error"),
    false,
  );
};

/** The real binary, or a failure — a missing prerequisite is never a skip. */
const requireExecutable = (): string => {
  const executableOverride = process.env.CODEHAVEN_OPENCODE_EXECUTABLE;
  const executable = resolveOpenCodeExecutable({
    platform: process.platform,
    env: process.env,
    ...(executableOverride === undefined ? {} : { executablePath: executableOverride }),
  });
  if (executable === undefined) {
    throw new Error(
      "OpenCode live prerequisite unavailable: install OpenCode or set CODEHAVEN_OPENCODE_EXECUTABLE",
    );
  }
  return executable;
};

const liveAdapter = (t: TestContext) => {
  const registry = new ProcessRegistry();
  // The children must be dead before their working directory is removed: a
  // live `opencode.exe` holds the directory open, and Windows refuses to
  // delete a directory a live process still holds (EPERM).
  t.after(() => registry.terminateAll());
  const root = workspace(t);
  const launches: AgentProcessLaunch[] = [];
  const bridgePort = createAgentProcessPort({ registry, logger: createLogger(() => {}) });
  const processPort: AgentProcessPort = {
    launch: async (input) => {
      launches.push({ ...input, args: [...input.args], env: { ...input.env } });
      return bridgePort.launch(input);
    },
  };
  const executable = requireExecutable();
  const adapter = createOpenCodeAdapter({
    process: processPort,
    platform: process.platform,
    executablePath: executable,
    fileExists: () => true,
  });
  return { adapter, executable, launches, root };
};

test("OpenCode runs through the bridge-owned ACP transport", async (t) => {
  const { adapter, executable, launches, root } = liveAdapter(t);

  assert.deepEqual(await adapter.detect(), { available: true });
  const capabilitiesBeforeStart = await adapter.capabilities();
  assert.equal(capabilitiesBeforeStart.capabilities.structuredEvents, true);
  assert.equal(capabilitiesBeforeStart.capabilities.approvals, false);
  assert.equal(capabilitiesBeforeStart.capabilities.cancellation, true);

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
    firstEvents = await withTimeout(
      firstEventsPromise,
      "OpenCode did not finish the first live run",
    );
  } catch (error) {
    await adapter.stop({ run: first.value });
    await firstEventsPromise.catch(() => undefined);
    throw error;
  }
  assertSuccessfulRun(firstEvents);
  assert.deepEqual(launches[0], { executable, args: ["acp"], cwd: root, env: {} });

  const resumed = await adapter.start({
    laneId: LANE_ID,
    workspaceRoot: root,
    instructions: "Respond with the single word RESUMED. Do not use tools.",
    resume: { fromRunId: first.value.runId },
  });
  assert.equal(resumed.ok, true);
  if (!resumed.ok) return;
  const resumedEventsPromise = collectEvents(adapter.events(resumed.value));
  let resumedEvents: AgentEvent[];
  try {
    resumedEvents = await withTimeout(
      resumedEventsPromise,
      "OpenCode did not finish the resumed live run",
    );
  } catch (error) {
    await adapter.stop({ run: resumed.value });
    await resumedEventsPromise.catch(() => undefined);
    throw error;
  }
  assertSuccessfulRun(resumedEvents);
  assert.deepEqual(launches[1], { executable, args: ["acp"], cwd: root, env: {} });

  const serializedEvents = JSON.stringify([...firstEvents, ...resumedEvents]);
  assert.equal(serializedEvents.includes("READY"), false);
  assert.equal(serializedEvents.includes("RESUMED"), false);
  assert.equal(serializedEvents.includes("agent_thought_chunk"), false);
  assert.equal(serializedEvents.includes("usage"), false);
  assert.equal(first.value.runId.includes("ses_"), false);
  assert.equal(resumed.value.runId.includes("ses_"), false);

  const capabilitiesAfterStart = await adapter.capabilities();
  assert.notEqual(capabilitiesAfterStart.providerVersion, "unknown");
});

test("OpenCode cancels a live run through session/cancel and reports it gracefully", async (t) => {
  const { adapter, root } = liveAdapter(t);

  const capabilities = await adapter.capabilities();
  assert.equal(capabilities.capabilities.cancellation, true);

  const started = await adapter.start({
    laneId: LANE_ID,
    workspaceRoot: root,
    instructions:
      "Write the integers from 1 to 400, one per line, with no commentary. Do not use tools.",
  });
  assert.equal(started.ok, true);
  if (!started.ok) return;

  const eventsPromise = collectEvents(adapter.events(started.value));
  // No sleep: the prompt is long enough that it cannot finish before the
  // cancel frame reaches the same process, and the wait below is the condition
  // the assertions check.
  const stopped = await adapter.stop({ run: started.value });
  const events = await withTimeout(eventsPromise, "OpenCode did not settle the cancelled live run");

  assert.deepEqual(stopped, {
    ok: true,
    value: { runId: started.value.runId, state: "cancelled", graceful: true },
  });
  for (const event of events) agentEventSchema.parse(event);
  assert.equal(events[0]?.type, "session_started");
  assert.equal(events.at(-1)?.type, "session_finished");
  assert.equal(events.at(-1)?.agentState, "cancelled");
  assert.equal(
    events.some((event) => event.type === "session_error"),
    false,
  );

  const serialized = JSON.stringify(events);
  assert.equal(serialized.includes("integers"), false);
  assert.equal(serialized.includes("ses_"), false);
  assert.equal(started.value.runId.includes("ses_"), false);
});
