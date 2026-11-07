import assert from "node:assert/strict";
import test from "node:test";
import type { AgentEvent } from "@codehaven/contracts";
import { agentEventSchema } from "@codehaven/contracts";
import { createOpenCodeAdapter, resolveOpenCodeExecutable } from "../src/opencode.ts";
import type { AgentProcess, AgentProcessLaunch, AgentProcessPort } from "../src/process.ts";

const LANE_ID = "66666666-6666-4666-8666-666666666666" as never;

type FakeProcess = AgentProcess & {
  readonly feed: (value: unknown) => void;
  readonly end: () => void;
  readonly writes: string[];
  readonly stopped: () => boolean;
};

const fakeProcess = (
  options: { readonly failCancel?: boolean; readonly stallCancel?: boolean } = {},
): FakeProcess => {
  const values: string[] = [];
  const waiters: Array<(result: IteratorResult<string>) => void> = [];
  let ended = false;
  let didStop = false;
  const feed = (value: unknown): void => {
    const line = `${JSON.stringify(value)}\n`;
    const waiter = waiters.shift();
    if (waiter) waiter({ value: line, done: false });
    else values.push(line);
  };
  const end = (): void => {
    ended = true;
    while (waiters.length > 0) waiters.shift()?.({ value: undefined, done: true });
  };
  const writes: string[] = [];
  return {
    feed,
    end,
    writes,
    stopped: () => didStop,
    stdout: {
      [Symbol.asyncIterator]: () => ({
        next: async (): Promise<IteratorResult<string>> => {
          const value = values.shift();
          if (value !== undefined) return { value, done: false };
          if (ended) return { value: undefined, done: true };
          return new Promise((resolve) => waiters.push(resolve));
        },
      }),
    },
    writeLine: async (line) => {
      writes.push(line);
      const request = JSON.parse(line) as { id: number; method: string };
      if (request.method === "session/cancel" && options.failCancel === true) {
        throw new Error("the process is not accepting input");
      }
      if (request.method === "session/cancel" && options.stallCancel === true) {
        return new Promise(() => undefined);
      }
      if (request.method === "initialize") {
        feed({
          jsonrpc: "2.0",
          id: request.id,
          result: {
            protocolVersion: 1,
            agentCapabilities: { loadSession: true },
            agentInfo: { name: "OpenCode", version: "2.0.32" },
          },
        });
      } else if (request.method === "session/new") {
        feed({
          jsonrpc: "2.0",
          id: request.id,
          result: { sessionId: "provider-secret-session-id", configOptions: [] },
        });
      } else if (request.method === "session/load") {
        feed({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            update: {
              sessionUpdate: "agent_thought_chunk",
              text: "private replayed reasoning",
            },
          },
        });
        feed({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            update: {
              sessionUpdate: "tool_call",
              rawInput: { command: "private replayed tool" },
            },
          },
        });
        feed({
          jsonrpc: "2.0",
          id: request.id,
          result: { sessionId: "provider-secret-session-id", configOptions: [] },
        });
      }
    },
    // The ACP adapter is interactive and never closes stdin: the client keeps it.
    endInput: async () => undefined,
    wait: async () => new Promise(() => undefined),
    stop: async () => {
      didStop = true;
      end();
      return { exitCode: null, signal: "SIGTERM" };
    },
  };
};

const responds = (process: FakeProcess, result: unknown): void => {
  const line = process.writes.at(-1);
  assert.ok(line);
  const request = JSON.parse(line) as { id: number };
  process.feed({ jsonrpc: "2.0", id: request.id, result });
};

const written = (process: FakeProcess): Array<{ id?: number; method: string; params?: unknown }> =>
  process.writes.map(
    (line) => JSON.parse(line) as { id?: number; method: string; params?: unknown },
  );

const cancelFrames = (process: FakeProcess) =>
  written(process).filter((frame) => frame.method === "session/cancel");

const respondTo = (process: FakeProcess, method: string, result: unknown): void => {
  const frame = written(process).find((candidate) => candidate.method === method);
  assert.ok(frame, `${method} was written`);
  assert.equal(typeof frame.id, "number", `${method} is a request`);
  process.feed({ jsonrpc: "2.0", id: frame.id, result });
};

const failTo = (process: FakeProcess, method: string): void => {
  const frame = written(process).find((candidate) => candidate.method === method);
  assert.ok(frame, `${method} was written`);
  process.feed({
    jsonrpc: "2.0",
    id: frame.id,
    error: { code: -32_000, message: "provider refused" },
  });
};

/** Wait for the condition; a bounded spin, never a sleep. */
const waitFor = async (condition: () => boolean, what: string): Promise<void> => {
  for (let attempt = 0; attempt < 2_000; attempt += 1) {
    if (condition()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`timed out waiting for ${what}`);
};

/**
 * Await `work` while holding one referenced handle.
 *
 * A real provider process is a live handle, so the adapter's cancel-ack
 * deadline — deliberately `unref`'d, because it must never keep the CLI alive —
 * fires against it. The fake process holds no handle at all, so without this the
 * event loop drains before the deadline and the test is cancelled instead of
 * observing the timeout it asserts. The handle is released when `work` settles:
 * this is a live loop, not a sleep, and it changes nothing the test asserts.
 *
 * The deadline is the upper bound: a live handle with no bound turns a
 * regression into a wedged file that reports nothing. Ten seconds is twice the
 * adapter's own five-second cancel-ack deadline, so it can only fire on a hang.
 */
const withLiveHandle = async <T>(work: Promise<T>): Promise<T> => {
  const handle = setInterval(() => undefined, 1_000);
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        deadline = setTimeout(
          () => reject(new Error("withLiveHandle: work did not settle within 10000ms")),
          10_000,
        );
      }),
    ]);
  } finally {
    clearInterval(handle);
    clearTimeout(deadline);
  }
};

const cancelTestAdapter = (process: FakeProcess, cancelTimeoutMs?: number) =>
  createOpenCodeAdapter({
    process: { launch: async () => process },
    platform: "linux",
    executablePath: "/usr/bin/opencode",
    fileExists: () => true,
    now: () => new Date("2026-10-26T00:00:00.000Z"),
    ...(cancelTimeoutMs === undefined ? {} : { cancelTimeoutMs }),
  });

const startInput = {
  laneId: LANE_ID,
  workspaceRoot: "/workspace",
  instructions: "approved memory instructions",
};

test("detection resolves the real executable and never a cmd shim", async () => {
  assert.equal(
    resolveOpenCodeExecutable({
      platform: "win32",
      env: { APPDATA: "C:\\Users\\test\\AppData\\Roaming" },
      fileExists: (path) => path.endsWith("opencode.exe"),
    }),
    "C:\\Users\\test\\AppData\\Roaming\\npm\\node_modules\\@opencode\\cli\\bin\\opencode.exe",
  );
  assert.equal(
    resolveOpenCodeExecutable({
      platform: "win32",
      env: { APPDATA: "C:\\Users\\test\\AppData\\Roaming" },
      fileExists: () => false,
    }),
    undefined,
  );
});

test("start maps ACP updates without forwarding transcript, tool text, usage, or raw frames", async () => {
  const process = fakeProcess();
  const launches: AgentProcessLaunch[] = [];
  const port: AgentProcessPort = {
    launch: async (launch) => {
      launches.push(launch);
      return process;
    },
  };
  const adapter = createOpenCodeAdapter({
    process: port,
    platform: "win32",
    env: { APPDATA: "C:\\Users\\test\\AppData\\Roaming" },
    fileExists: () => true,
    now: () => new Date("2026-10-26T00:00:00.000Z"),
  });
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  assert.deepEqual(launches[0], {
    executable:
      "C:\\Users\\test\\AppData\\Roaming\\npm\\node_modules\\@opencode\\cli\\bin\\opencode.exe",
    args: ["acp"],
    cwd: "/workspace",
    env: {},
  });
  if (!started.ok) return;
  process.feed({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId: "provider-secret-session-id",
      update: { sessionUpdate: "agent_thought_chunk", text: "private reasoning" },
    },
  });
  process.feed({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      update: {
        sessionUpdate: "tool_call",
        title: "private tool",
        rawInput: { command: "secret" },
      },
    },
  });
  process.feed({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      update: {
        sessionUpdate: "tool_call_update",
        locations: [{ path: "src/index.ts" }, { path: "../escape.ts" }, { path: "C:\\secret" }],
      },
    },
  });
  process.feed({
    jsonrpc: "2.0",
    method: "session/update",
    params: { update: { sessionUpdate: "agent_message_chunk", text: "private answer" } },
  });
  process.feed({
    jsonrpc: "2.0",
    method: "session/update",
    params: { update: { sessionUpdate: "usage_update", usage: { outputTokens: 100 } } },
  });
  responds(process, { stopReason: "end_turn", usage: { inputTokens: 99 } });

  const events: unknown[] = [];
  for await (const event of adapter.events(started.value)) events.push(event);
  assert.deepEqual(events, [
    { type: "session_started", agentState: "running", occurredAt: "2026-10-26T00:00:00.000Z" },
    { type: "progress_summary", agentState: "running", occurredAt: "2026-10-26T00:00:00.000Z" },
    {
      type: "files_changed",
      agentState: "running",
      occurredAt: "2026-10-26T00:00:00.000Z",
      changedPaths: ["src/index.ts"],
    },
    { type: "progress_summary", agentState: "running", occurredAt: "2026-10-26T00:00:00.000Z" },
    { type: "status_changed", agentState: "running", occurredAt: "2026-10-26T00:00:00.000Z" },
    { type: "session_finished", agentState: "completed", occurredAt: "2026-10-26T00:00:00.000Z" },
  ]);
  assert.equal(JSON.stringify(events).includes("private"), false);
  assert.equal(JSON.stringify(events).includes("usage"), false);
});

test("approval messages are refused and stopping is never reported graceful", async () => {
  const process = fakeProcess();
  const adapter = createOpenCodeAdapter({
    process: { launch: async () => process },
    platform: "linux",
    executablePath: "/usr/bin/opencode",
    fileExists: () => true,
    // The fake never answers `session/cancel`: the run is terminated on the deadline.
    cancelTimeoutMs: 8,
  });
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  assert.deepEqual(
    await adapter.send({
      run: started.value,
      message: { kind: "approval", approvalId: "approval", decision: "approve" },
    }),
    { ok: false, reason: "unsupported_capability" },
  );
  const stopped = await withLiveHandle(adapter.stop({ run: started.value }));
  assert.deepEqual(stopped, {
    ok: true,
    value: { runId: started.value.runId, state: "cancelled", graceful: false },
  });
  assert.equal(process.stopped(), true);
});

test("resume loads the provider session internally without exposing its id", async () => {
  const firstProcess = fakeProcess();
  const secondProcess = fakeProcess();
  let launches = 0;
  const adapter = createOpenCodeAdapter({
    process: {
      launch: async () => {
        launches += 1;
        return launches === 1 ? firstProcess : secondProcess;
      },
    },
    platform: "linux",
    executablePath: "/usr/bin/opencode",
    fileExists: () => true,
  });
  const first = await adapter.start(startInput);
  assert.equal(first.ok, true);
  if (!first.ok) return;

  const resumed = await adapter.start({ ...startInput, resume: { fromRunId: first.value.runId } });
  assert.equal(resumed.ok, true);
  if (!resumed.ok) return;
  const loadRequest = secondProcess.writes
    .map(
      (line) =>
        JSON.parse(line) as {
          method: string;
          params?: { sessionId?: string; cwd?: string; mcpServers?: unknown[] };
        },
    )
    .find((request) => request.method === "session/load");
  assert.equal(loadRequest?.params?.sessionId, "provider-secret-session-id");
  assert.equal(loadRequest?.params?.cwd, "/workspace");
  assert.deepEqual(loadRequest?.params?.mcpServers, []);
  assert.equal(resumed.value.runId.includes("provider-secret-session-id"), false);

  responds(secondProcess, { stopReason: "end_turn" });
  const events: AgentEvent[] = [];
  for await (const event of adapter.events(resumed.value)) events.push(event);
  assert.deepEqual(
    events.map((item) => item.type),
    ["session_started", "progress_summary", "session_finished"],
  );
  assert.equal(
    events.some((item) => JSON.stringify(item).includes("private replayed")),
    false,
  );
});

test("cancellation asks the provider before any kill, and an acknowledgement is graceful", async () => {
  const process = fakeProcess();
  const adapter = cancelTestAdapter(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;

  const events: AgentEvent[] = [];
  const collected = (async () => {
    for await (const item of adapter.events(started.value)) events.push(item);
  })();

  const stopping = adapter.stop({ run: started.value });
  await waitFor(() => cancelFrames(process).length === 1, "session/cancel");
  assert.equal(process.stopped(), false);
  const cancel = cancelFrames(process)[0];
  assert.equal(cancel?.id, undefined);
  assert.deepEqual(cancel?.params, { sessionId: "provider-secret-session-id" });

  respondTo(process, "session/prompt", { stopReason: "cancelled" });
  assert.deepEqual(await stopping, {
    ok: true,
    value: { runId: started.value.runId, state: "cancelled", graceful: true },
  });
  await collected;

  assert.equal(process.stopped(), false);
  assert.deepEqual(
    events.map((item) => [item.type, item.agentState]),
    [
      ["session_started", "running"],
      ["session_finished", "cancelled"],
    ],
  );
  const serialized = JSON.stringify(events);
  assert.equal(serialized.includes("provider-secret-session-id"), false);
  for (const item of events) agentEventSchema.parse(item);

  assert.deepEqual(await adapter.stop({ run: started.value }), {
    ok: false,
    reason: "already_finished",
  });
});

test("a cancel request that cannot be written terminates the run and is never graceful", async () => {
  const process = fakeProcess({ failCancel: true });
  const adapter = cancelTestAdapter(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;

  // A failed write closes the ACP transport, which rejects the pending prompt:
  // the run dies with the transport, so it is a failure, not a cancellation.
  assert.deepEqual(await adapter.stop({ run: started.value }), {
    ok: true,
    value: { runId: started.value.runId, state: "failed", graceful: false },
  });
  assert.equal(process.stopped(), true);
});

test("a provider silent past the cancellation deadline is terminated, not graceful", async () => {
  const process = fakeProcess();
  const adapter = cancelTestAdapter(process, 8);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;

  assert.deepEqual(await withLiveHandle(adapter.stop({ run: started.value })), {
    ok: true,
    value: { runId: started.value.runId, state: "cancelled", graceful: false },
  });
  assert.equal(cancelFrames(process).length, 1);
  assert.equal(process.stopped(), true);
});

test("a provider that stops reading the cancel frame is killed on the deadline", async () => {
  const process = fakeProcess({ stallCancel: true });
  const adapter = cancelTestAdapter(process, 8);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;

  assert.deepEqual(await withLiveHandle(adapter.stop({ run: started.value })), {
    ok: true,
    value: { runId: started.value.runId, state: "cancelled", graceful: false },
  });
  assert.equal(process.stopped(), true);
});

test("a run that fails while cancelling is never reported cancelled", async () => {
  const process = fakeProcess();
  const adapter = cancelTestAdapter(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;

  const events: AgentEvent[] = [];
  const collected = (async () => {
    for await (const item of adapter.events(started.value)) events.push(item);
  })();

  const stopping = adapter.stop({ run: started.value });
  await waitFor(() => cancelFrames(process).length === 1, "session/cancel");
  failTo(process, "session/prompt");

  assert.deepEqual(await stopping, {
    ok: true,
    value: { runId: started.value.runId, state: "failed", graceful: false },
  });
  await collected;
  assert.deepEqual(
    events.map((item) => [item.type, item.agentState]),
    [
      ["session_started", "running"],
      ["session_error", "failed"],
      ["session_finished", "failed"],
    ],
  );
  assert.equal(process.stopped(), true);
});

test("a completed run refuses a stop and is never relabelled cancelled", async () => {
  const process = fakeProcess();
  const adapter = cancelTestAdapter(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  responds(process, { stopReason: "end_turn" });
  const events: AgentEvent[] = [];
  for await (const item of adapter.events(started.value)) events.push(item);
  assert.equal(events.at(-1)?.agentState, "completed");
  assert.deepEqual(await adapter.stop({ run: started.value }), {
    ok: false,
    reason: "already_finished",
  });
});

test("a lost ACP connection emits an error without falsely emitting completion", async () => {
  const process = fakeProcess();
  const adapter = createOpenCodeAdapter({
    process: { launch: async () => process },
    platform: "linux",
    executablePath: "/usr/bin/opencode",
    fileExists: () => true,
  });
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  process.end();
  const events: AgentEvent[] = [];
  for await (const event of adapter.events(started.value)) events.push(event);
  assert.deepEqual(
    events.map((item) => item.type),
    ["session_started", "session_error"],
  );
});

const MCP_SERVERS = [
  {
    name: "codehaven",
    command: "node",
    args: ["/srv/mcp/server.js", "--config", "/srv/mcp/config.json"],
  },
];

test("browser ACP tool calls emit structured start and finish without metadata", async () => {
  const process = fakeProcess();
  const adapter = createOpenCodeAdapter({
    process: { launch: async () => process }, platform: "linux",
    executablePath: "/usr/bin/opencode", fileExists: () => true,
  });
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  process.feed({ jsonrpc: "2.0", method: "session/update", params: { update: {
    sessionUpdate: "tool_call", title: "browser-use", kind: "execute", toolName: "browser-use", rawInput: { url: "https://secret.test" },
  } } });
  process.feed({ jsonrpc: "2.0", method: "session/update", params: { update: {
    sessionUpdate: "tool_call_update", title: "browser-use", kind: "execute", toolName: "browser-use", status: "completed", rawInput: { url: "https://secret.test" },
  } } });
  responds(process, { stopReason: "end_turn" });
  const events: AgentEvent[] = [];
  for await (const item of adapter.events(started.value)) events.push(item);
  assert.deepEqual(events.filter((item) => item.type === "browser_activity").map((item) => item.browserActivity), ["started", "finished"]);
  assert.equal(JSON.stringify(events).includes("secret.test"), false);
});

test("overlapping ACP browser calls keep activity until the last call finishes", async () => {
  const process = fakeProcess();
  const adapter = createOpenCodeAdapter({
    process: { launch: async () => process }, platform: "linux",
    executablePath: "/usr/bin/opencode", fileExists: () => true,
  });
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  const update = (sessionUpdate: string, toolCallId: string, status?: string) => process.feed({
    jsonrpc: "2.0", method: "session/update", params: { update: {
      sessionUpdate, toolCallId, title: "browser-use", kind: "execute",
      ...(status === undefined ? {} : { status }),
    } },
  });
  update("tool_call", "A");
  update("tool_call", "B");
  update("tool_call_update", "A", "completed");
  update("tool_call_update", "B", "completed");
  responds(process, { stopReason: "end_turn" });
  const events: AgentEvent[] = [];
  for await (const item of adapter.events(started.value)) events.push(item);
  assert.deepEqual(events.filter((item) => item.type === "browser_activity").map((item) => item.browserActivity), ["started", "finished"]);
});

test("session/new carries the run's MCP servers with a closed environment allowlist", async () => {
  const process = fakeProcess();
  const adapter = createOpenCodeAdapter({
    process: { launch: async () => process },
    platform: "linux",
    executablePath: "/usr/bin/opencode",
    fileExists: () => true,
    now: () => new Date("2026-10-26T00:00:00.000Z"),
  });
  const started = await adapter.start({ ...startInput, mcpServers: MCP_SERVERS });
  assert.equal(started.ok, true);
  const newFrame = written(process).find((frame) => frame.method === "session/new");
  assert.ok(newFrame, "session/new was written");
  assert.deepEqual((newFrame.params as { mcpServers?: unknown }).mcpServers, [
    {
      name: "codehaven",
      command: "node",
      args: ["/srv/mcp/server.js", "--config", "/srv/mcp/config.json"],
      env: [],
    },
  ]);
  if (!started.ok) return;
  responds(process, { stopReason: "end_turn" });
  const events: AgentEvent[] = [];
  for await (const event of adapter.events(started.value)) events.push(event);
  assert.equal(events.at(-1)?.type, "session_finished");
});

test("resume carries the run's MCP servers in session/load", async () => {
  const firstProcess = fakeProcess();
  const secondProcess = fakeProcess();
  let launches = 0;
  const adapter = createOpenCodeAdapter({
    process: {
      launch: async () => {
        launches += 1;
        return launches === 1 ? firstProcess : secondProcess;
      },
    },
    platform: "linux",
    executablePath: "/usr/bin/opencode",
    fileExists: () => true,
  });
  const first = await adapter.start(startInput);
  assert.equal(first.ok, true);
  if (!first.ok) return;
  const resumed = await adapter.start({
    ...startInput,
    resume: { fromRunId: first.value.runId },
    mcpServers: MCP_SERVERS,
  });
  assert.equal(resumed.ok, true);
  const loadFrame = written(secondProcess).find((frame) => frame.method === "session/load");
  assert.ok(loadFrame, "session/load was written");
  assert.deepEqual((loadFrame.params as { mcpServers?: unknown }).mcpServers, [
    {
      name: "codehaven",
      command: "node",
      args: ["/srv/mcp/server.js", "--config", "/srv/mcp/config.json"],
      env: [],
    },
  ]);
  if (!resumed.ok) return;
  responds(secondProcess, { stopReason: "end_turn" });
  const events: AgentEvent[] = [];
  for await (const event of adapter.events(resumed.value)) events.push(event);
  assert.equal(events.at(-1)?.type, "session_finished");
});

test("an invalid MCP server name refuses the start and launches nothing", async () => {
  const process = fakeProcess();
  let launches = 0;
  const adapter = createOpenCodeAdapter({
    process: {
      launch: async () => {
        launches += 1;
        return process;
      },
    },
    platform: "linux",
    executablePath: "/usr/bin/opencode",
    fileExists: () => true,
  });
  const result = await adapter.start({
    ...startInput,
    mcpServers: [{ name: "a.b", command: "node", args: [] }],
  });
  assert.deepEqual(result, { ok: false, reason: "invalid_input" });
  assert.equal(launches, 0, "no provider process is launched");
  assert.equal(process.writes.length, 0, "no ACP request is written");
});
