import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { type AgentEvent, agentEventSchema, createLogger } from "@codehaven/contracts";
import { createAgentProcessPort } from "../../../apps/local-agent-bridge/src/agent-process.ts";
import { ProcessRegistry } from "../../../apps/local-agent-bridge/src/process-registry.ts";
import { createClaudeAdapter, resolveClaudeExecutable } from "../src/claude.ts";
import type { AgentProcessLaunch, AgentProcessPort } from "../src/process.ts";

/**
 * The manual live probe for `claude --print`.
 *
 * Run it deliberately, never as part of the default suite:
 *
 *   node --test packages/agent-core/test/claude-live.ts
 *
 * It spends tokens (one short model call per run) and needs a signed-in Claude
 * Code on this machine. It is what turns a documented claim in
 * `docs/compatibility/claude-code.md` into an observed one; the unit tests in
 * `claude.test.ts` only prove this adapter reads the documented envelopes.
 */

const LANE_ID = "66666666-6666-4666-8666-666666666666" as never;
const LIVE_TIMEOUT_MS = 180_000;

const workspace = (t: TestContext): string => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-claude-live-"));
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
  const override = process.env.CODEHAVEN_CLAUDE_EXECUTABLE;
  const executable = resolveClaudeExecutable({
    platform: process.platform,
    env: process.env,
    ...(override === undefined ? {} : { executablePath: override }),
  });
  if (executable === undefined) {
    throw new Error(
      "Claude Code live prerequisite unavailable: install Claude Code or set CODEHAVEN_CLAUDE_EXECUTABLE",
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
  const adapter = createClaudeAdapter({
    process: processPort,
    platform: process.platform,
    executablePath: executable,
    fileExists: () => true,
    detectionCwd: root,
  });
  return { adapter, executable, launches, root };
};

test("Claude Code reports its version and finishes a documented stream run", async (t) => {
  const { adapter, executable, launches, root } = liveAdapter(t);

  const detection = await adapter.detect();
  assert.equal(detection.available, true);
  assert.match(detection.version ?? "", /^\d+\.\d+\.\d+/);
  const capabilities = await adapter.capabilities();
  assert.equal(capabilities.providerId, "claude-code");
  assert.equal(capabilities.capabilities.structuredEvents, true);
  assert.equal(capabilities.capabilities.approvals, false);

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
    firstEvents = await withTimeout(firstEventsPromise, "Claude Code did not finish the live run");
  } catch (error) {
    await adapter.stop({ run: first.value });
    await firstEventsPromise.catch(() => undefined);
    throw error;
  }
  for (const event of firstEvents) agentEventSchema.parse(event);
  assert.equal(firstEvents[0]?.type, "session_started");
  assert.equal(firstEvents.at(-1)?.type, "session_finished");
  assert.equal(firstEvents.at(-1)?.agentState, "completed");
  assert.equal(
    firstEvents.some((event) => event.type === "session_error"),
    false,
  );
  assert.deepEqual(launches[0]?.args.slice(0, 7), [
    "--print",
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    "acceptEdits",
    "--permission-prompts",
  ]);
  assert.equal(launches[0]?.executable, executable);
  assert.equal(launches[0]?.cwd, root);
  assert.deepEqual(launches[0]?.env, {});
  assert.equal(JSON.stringify(firstEvents).includes("READY"), false);
  assert.equal(first.value.runId.includes("READY"), false);

  // Resume proves the session id the adapter kept from `system/init`.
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
      "Claude Code did not finish the resumed live run",
    );
  } catch (error) {
    await adapter.stop({ run: resumed.value });
    await resumedEventsPromise.catch(() => undefined);
    throw error;
  }
  for (const event of resumedEvents) agentEventSchema.parse(event);
  assert.equal(resumedEvents.at(-1)?.agentState, "completed");
  const resumedArgs = launches[1]?.args ?? [];
  const resumeIndex = resumedArgs.indexOf("--resume");
  assert.notEqual(resumeIndex, -1, "the resumed run passes --resume");
  const sessionId = resumedArgs[resumeIndex + 1];
  assert.equal(typeof sessionId, "string");
  assert.notEqual(sessionId, "", "the provider session id was kept from the first run");
  assert.equal(JSON.stringify([...firstEvents, ...resumedEvents]).includes(sessionId ?? ""), false);
});

test("Claude Code is stopped by terminating the process", async (t) => {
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
  // No sleep: the prompt is long enough that the turn cannot finish before the
  // signal reaches the process, and the wait below is the condition asserted.
  const stopped = await adapter.stop({ run: started.value });
  const events = await withTimeout(eventsPromise, "the stopped run did not settle");

  assert.deepEqual(stopped, {
    ok: true,
    value: { runId: started.value.runId, state: "cancelled", graceful: false },
  });
  for (const event of events) agentEventSchema.parse(event);
  assert.equal(events.at(-1)?.type, "session_finished");
  assert.equal(events.at(-1)?.agentState, "cancelled");
});
