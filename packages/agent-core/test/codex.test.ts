import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { type AgentEvent, agentEventSchema } from "@codehaven/contracts";
import { type CodexAdapterOptions, createCodexAdapter, resolveCodexExecutable } from "../src/codex.ts";
import type { AgentProcess, AgentProcessLaunch, AgentProcessPort } from "../src/process.ts";

const LANE_ID = "66666666-6666-4666-8666-666666666666" as never;

type Exit = { readonly exitCode: number | null; readonly signal: string | null };

type FakeProcess = AgentProcess & {
  /** One JSON value, framed the way `--json` frames it. */
  readonly feed: (value: unknown) => void;
  /** Arbitrary bytes, for the line that is not JSON. */
  readonly feedRaw: (chunk: string) => void;
  /** The process exits. Nothing after this is delivered. */
  readonly end: (exitCode?: number | null, signal?: string | null) => void;
  readonly writes: string[];
  readonly stopped: () => boolean;
  /** Ordered trace: one `"read"` per stdout read and one `"endInput"` per close. */
  readonly calls: string[];
};

/**
 * A process the test drives by hand: chunks in, exit code out, and a record of
 * every write it was sent. No timers: the adapter never sleeps, so neither
 * does this.
 */
const fakeProcess = (options: { readonly failEndInput?: boolean } = {}): FakeProcess => {
  const values: string[] = [];
  const waiters: Array<(result: IteratorResult<string>) => void> = [];
  const writes: string[] = [];
  const calls: string[] = [];
  let ended = false;
  let didStop = false;
  let resolveWait: (result: Exit) => void = () => {
    // Replaced by the executor below before anything can await it.
  };
  const waited = new Promise<Exit>((resolve) => {
    resolveWait = resolve;
  });
  const end = (exitCode: number | null = 0, signal: string | null = null): void => {
    if (ended) return;
    ended = true;
    while (waiters.length > 0) waiters.shift()?.({ value: undefined, done: true });
    resolveWait({ exitCode, signal });
  };
  const feedRaw = (chunk: string): void => {
    const waiter = waiters.shift();
    if (waiter) waiter({ value: chunk, done: false });
    else values.push(chunk);
  };
  return {
    feed: (value) => feedRaw(`${JSON.stringify(value)}\n`),
    feedRaw,
    end,
    writes,
    calls,
    stopped: () => didStop,
    stdout: {
      [Symbol.asyncIterator]: () => ({
        next: async (): Promise<IteratorResult<string>> => {
          calls.push("read");
          const value = values.shift();
          if (value !== undefined) return { value, done: false };
          if (ended) return { value: undefined, done: true };
          return new Promise((resolve) => waiters.push(resolve));
        },
      }),
    },
    writeLine: async (line) => {
      writes.push(line);
    },
    endInput: async () => {
      calls.push("endInput");
      if (options.failEndInput === true) throw new Error("the pipe is gone");
    },
    wait: async () => waited,
    stop: async () => {
      didStop = true;
      end(null, "SIGTERM");
      return { exitCode: null, signal: "SIGTERM" };
    },
  };
};

const portOf = (
  processes: FakeProcess[],
  options: { readonly failLaunch?: boolean } = {},
): { readonly port: AgentProcessPort; readonly launches: AgentProcessLaunch[] } => {
  const launches: AgentProcessLaunch[] = [];
  return {
    launches,
    port: {
      launch: async (input) => {
        launches.push({ ...input, args: [...input.args], env: { ...input.env } });
        if (options.failLaunch === true) throw new Error("spawn failed");
        const next = processes.shift();
        if (next === undefined) throw new Error("no fake process left");
        return next;
      },
    },
  };
};

const adapterOver = (
  process: FakeProcess,
  overrides: Partial<CodexAdapterOptions> = {},
): ReturnType<typeof createCodexAdapter> =>
  createCodexAdapter({
    process: { launch: async () => process },
    platform: "linux",
    executablePath: "/usr/bin/codex",
    fileExists: () => true,
    now: () => new Date("2026-10-26T00:00:00.000Z"),
    ...overrides,
  });

const collect = async (events: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> => {
  const result: AgentEvent[] = [];
  for await (const event of events) result.push(event);
  for (const event of result) agentEventSchema.parse(event);
  return result;
};

const types = (events: readonly AgentEvent[]): string[] => events.map((event) => event.type);

const startInput = {
  laneId: LANE_ID,
  workspaceRoot: "/workspace",
  instructions: "approved memory instructions",
};

test("Windows resolver finds the npm package vendor executable after PATH lookup", () => {
  const pathDirectory = "C:/project";
  const packageRoot = join(pathDirectory, "node_modules", "@openai", "codex");
  const entrypoint = join(packageRoot, "bin", "codex.js");
  const executable = join(packageRoot, "node_modules", "@openai/codex-win32-x64", "vendor", "x86_64-pc-windows-msvc", "bin", "codex.exe");
  const existing = new Set([entrypoint, executable]);

  assert.equal(
    resolveCodexExecutable({
      platform: "win32",
      arch: "x64",
      env: { PATH: pathDirectory },
      fileExists: (candidate) => existing.has(candidate),
    }),
    executable,
  );
});

test("detection runs the version command through the port and never guesses a version", async () => {
  const versioned = fakeProcess();
  versioned.feedRaw("codex-cli 0.163.0\n");
  versioned.end(0);
  const first = portOf([versioned]);
  const adapter = adapterOver(versioned, { process: first.port });

  assert.deepEqual(await adapter.detect(), { available: true, version: "0.163.0" });
  assert.deepEqual(first.launches, [
    { executable: "/usr/bin/codex", args: ["--version"], cwd: process.cwd(), env: {} },
  ]);
  assert.equal((await adapter.capabilities()).providerVersion, "0.163.0");
  assert.equal((await adapter.capabilities()).providerId, "codex");

  // A binary that answers with something that is not the documented version
  // line is available, and its version is not invented.
  const unversioned = fakeProcess();
  unversioned.feedRaw("codex 0.163.0 (build)\n");
  unversioned.end(0);
  const second = adapterOver(unversioned, { process: portOf([unversioned]).port });
  assert.deepEqual(await second.detect(), { available: true });
  assert.equal((await second.capabilities()).providerVersion, "unknown");

  // A provider that cannot be launched is not available, and nothing is claimed.
  const unavailable = adapterOver(fakeProcess(), {
    process: portOf([], { failLaunch: true }).port,
  });
  assert.deepEqual(await unavailable.detect(), { available: false });
});

test("a normal run maps the documented events and finishes only on a clean exit", async () => {
  const process = fakeProcess();
  const adapter = adapterOver(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;

  process.feed({ type: "thread.started", thread_id: "thread-secret-id" });
  process.feed({ type: "turn.started" });
  process.feed({
    type: "item.started",
    item: { id: "item_1", type: "command_execution", command: "cat private-secret" },
  });
  process.feed({
    type: "item.completed",
    item: { id: "item_1", type: "command_execution", command: "cat private-secret", exit_code: 0 },
  });
  process.feed({
    type: "item.completed",
    item: {
      id: "item_2",
      type: "file_change",
      status: "completed",
      changes: [
        { path: "src/index.ts", kind: "update" },
        { path: "/workspace/packages/core/src/a.ts", kind: "add" },
        { path: "/workspace/../escape.ts", kind: "update" },
        { path: "/etc/passwd", kind: "update" },
        { path: "src/../secret.ts", kind: "update" },
      ],
    },
  });
  process.feed({
    type: "item.completed",
    item: { id: "item_3", type: "reasoning", text: "private reasoning" },
  });
  process.feed({
    type: "item.completed",
    item: { id: "item_4", type: "agent_message", text: "private answer" },
  });
  process.feed({
    type: "item.completed",
    item: { id: "item_5", type: "error", message: "private warning" },
  });
  process.feed({ type: "turn.completed", usage: { input_tokens: 10, output_tokens: 2 } });
  process.end(0);

  const events = await collect(adapter.events(started.value));
  assert.deepEqual(events, [
    { type: "session_started", agentState: "running", occurredAt: "2026-10-26T00:00:00.000Z" },
    { type: "status_changed", agentState: "running", occurredAt: "2026-10-26T00:00:00.000Z" },
    { type: "progress_summary", agentState: "running", occurredAt: "2026-10-26T00:00:00.000Z" },
    { type: "status_changed", agentState: "running", occurredAt: "2026-10-26T00:00:00.000Z" },
    {
      type: "files_changed",
      agentState: "running",
      occurredAt: "2026-10-26T00:00:00.000Z",
      changedPaths: ["src/index.ts", "packages/core/src/a.ts"],
    },
    { type: "progress_summary", agentState: "running", occurredAt: "2026-10-26T00:00:00.000Z" },
    { type: "status_changed", agentState: "running", occurredAt: "2026-10-26T00:00:00.000Z" },
    { type: "session_finished", agentState: "completed", occurredAt: "2026-10-26T00:00:00.000Z" },
  ]);
  const serialized = JSON.stringify(events);
  for (const secret of ["private", "thread-secret-id", "/workspace", "/etc/passwd"]) {
    assert.equal(serialized.includes(secret), false, `${secret} never travels in an event`);
  }
  assert.equal(serialized.includes("usage"), false);
});

test("web search emits browser activity while an ordinary command remains generic", async () => {
  const process = fakeProcess();
  const adapter = adapterOver(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  process.feed({ type: "item.started", item: { type: "web_search", query: "private query" } });
  process.feed({ type: "item.completed", item: { type: "web_search", query: "private query" } });
  process.feed({ type: "item.started", item: { type: "command_execution", command: "npm run build" } });
  process.end(0);
  const events = await collect(adapter.events(started.value));
  assert.deepEqual(events.filter((item) => item.type === "browser_activity").map((item) => item.browserActivity), ["started", "finished"]);
  assert.equal(JSON.stringify(events).includes("private query"), false);
});

test("overlapping Codex browser items stay active until the last item completes", async () => {
  const process = fakeProcess();
  const adapter = adapterOver(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  process.feed({ type: "item.started", item: { id: "A", type: "web_search" } });
  process.feed({ type: "item.started", item: { id: "B", type: "web_search" } });
  process.feed({ type: "item.completed", item: { id: "A", type: "web_search" } });
  process.feed({ type: "item.completed", item: { id: "B", type: "web_search" } });
  process.feed({ type: "turn.completed" });
  process.end(0);
  const events = await collect(adapter.events(started.value));
  assert.deepEqual(events.filter((item) => item.type === "browser_activity").map((item) => item.browserActivity), ["started", "finished"]);
});

test("a provider error ends the stream without a finish", async () => {
  const process = fakeProcess();
  const adapter = adapterOver(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  process.feed({ type: "turn.started" });
  process.feed({ type: "error", message: "private crash text" });
  process.end(1);

  const events = await collect(adapter.events(started.value));
  assert.deepEqual(types(events), ["session_started", "status_changed", "session_error"]);
  assert.equal(events.at(-1)?.agentState, "failed");
  assert.equal(JSON.stringify(events).includes("private"), false);
});

test("a failed turn ends the stream without a finish", async () => {
  const process = fakeProcess();
  const adapter = adapterOver(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  process.feed({ type: "turn.failed", error: { message: "private failure" } });
  process.end(1);

  const events = await collect(adapter.events(started.value));
  assert.deepEqual(types(events), ["session_started", "session_error"]);
});

test("a line that is not JSON refuses the stream instead of crashing it", async () => {
  const process = fakeProcess();
  const adapter = adapterOver(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  process.feed({ type: "thread.started", thread_id: "thread-1" });
  process.feedRaw("this is not json\n");

  const events = await collect(adapter.events(started.value));
  assert.deepEqual(types(events), ["session_started", "session_error"]);
  assert.equal(process.stopped(), true);
  // The refused line is not echoed anywhere.
  assert.equal(JSON.stringify(events).includes("not json"), false);
});

test("a clean exit is a completion only when the provider said so", async () => {
  const quiet = fakeProcess();
  const quietAdapter = adapterOver(quiet);
  const quietRun = await quietAdapter.start(startInput);
  assert.equal(quietRun.ok, true);
  if (!quietRun.ok) return;
  quiet.feed({ type: "turn.started" });
  quiet.end(0);
  assert.deepEqual(types(await collect(quietAdapter.events(quietRun.value))), [
    "session_started",
    "status_changed",
    "session_error",
  ]);

  const dirty = fakeProcess();
  const dirtyAdapter = adapterOver(dirty);
  const dirtyRun = await dirtyAdapter.start(startInput);
  assert.equal(dirtyRun.ok, true);
  if (!dirtyRun.ok) return;
  dirty.feed({ type: "turn.started" });
  dirty.feed({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } });
  dirty.end(1);
  assert.deepEqual(types(await collect(dirtyAdapter.events(dirtyRun.value))), [
    "session_started",
    "status_changed",
    "session_error",
  ]);
});

test("stopping terminates the process and is never reported graceful", async () => {
  const process = fakeProcess();
  const adapter = adapterOver(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;

  const collected = collect(adapter.events(started.value));
  assert.deepEqual(await adapter.stop({ run: started.value }), {
    ok: true,
    value: { runId: "codex-run-1", state: "cancelled", graceful: false },
  });
  const events = await collected;
  assert.deepEqual(types(events), ["session_started", "session_finished"]);
  assert.equal(events.at(-1)?.agentState, "cancelled");
  assert.equal(process.stopped(), true);
  assert.deepEqual(await adapter.stop({ run: started.value }), {
    ok: false,
    reason: "already_finished",
  });
});

test("messages are refused rather than written to a stdin nobody reads", async () => {
  const process = fakeProcess();
  const adapter = adapterOver(process);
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
  assert.deepEqual(
    await adapter.send({ run: started.value, message: { kind: "text", text: "keep going" } }),
    { ok: false, reason: "unsupported_capability" },
  );
  assert.equal(process.writes.length, 0);
});

test("an unknown run is refused, and its events throw", async () => {
  const process = fakeProcess();
  const adapter = adapterOver(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;

  const unknown = { runId: "codex-run-99" };
  assert.deepEqual(await adapter.stop({ run: unknown }), { ok: false, reason: "unknown_run" });
  assert.deepEqual(await adapter.send({ run: unknown, message: { kind: "text", text: "hello" } }), {
    ok: false,
    reason: "unknown_run",
  });
  assert.throws(() => adapter.events(unknown), /unknown agent run/);
  // The run this adapter did issue is readable.
  process.end(0);
  await collect(adapter.events(started.value));
});

test("the launch is an argument array with a declared environment", async () => {
  const process = fakeProcess();
  const port = portOf([process]);
  const adapter = createCodexAdapter({
    process: port.port,
    platform: "linux",
    executablePath: "/usr/bin/codex",
    fileExists: () => true,
    // The child's whole environment, declared. Nothing is merged in.
    env: { CODEX_API_KEY: "declared-key" },
  });
  const started = await adapter.start({ ...startInput, model: "gpt-6.1-sol" });
  assert.equal(started.ok, true);
  assert.deepEqual(port.launches, [
    {
      executable: "/usr/bin/codex",
      args: [
        "exec",
        "--json",
        "-s",
        "workspace-write",
        "-m",
        "gpt-6.1-sol",
        "--",
        "approved memory instructions",
      ],
      cwd: "/workspace",
      env: { CODEX_API_KEY: "declared-key" },
    },
  ]);
  const [launch] = port.launches;
  assert.equal(typeof launch?.args, "object");
  // No shell string: the executable and the prompt are separate array entries.
  assert.equal(
    launch?.args.some((arg) => arg.includes("codex exec")),
    false,
  );
  if (started.ok) await adapter.stop({ run: started.value });
});

test("resume addresses the provider thread id from the run it was told to resume", async () => {
  const first = fakeProcess();
  const second = fakeProcess();
  const port = portOf([first, second]);
  const adapter = createCodexAdapter({
    process: port.port,
    platform: "linux",
    executablePath: "/usr/bin/codex",
    fileExists: () => true,
  });
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;

  // Before the provider names its thread there is nothing to address.
  assert.deepEqual(
    await adapter.start({ ...startInput, resume: { fromRunId: started.value.runId } }),
    { ok: false, reason: "unknown_run" },
  );

  first.feed({ type: "thread.started", thread_id: "thread-secret-id" });
  first.feed({ type: "turn.started" });
  first.feed({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } });
  first.end(0);
  await collect(adapter.events(started.value));

  const resumed = await adapter.start({
    ...startInput,
    resume: { fromRunId: started.value.runId },
  });
  assert.equal(resumed.ok, true);
  if (!resumed.ok) return;
  assert.deepEqual(port.launches[1]?.args, [
    "exec",
    "resume",
    "--json",
    "-c",
    'sandbox_mode="workspace-write"',
    "thread-secret-id",
    "--",
    "approved memory instructions",
  ]);
  assert.equal(resumed.value.runId.includes("thread-secret-id"), false);

  assert.deepEqual(await adapter.start({ ...startInput, resume: { fromRunId: "codex-run-404" } }), {
    ok: false,
    reason: "unknown_run",
  });

  second.feed({ type: "thread.started", thread_id: "thread-secret-id" });
  second.feed({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } });
  second.end(0);
  assert.equal((await collect(adapter.events(resumed.value))).at(-1)?.agentState, "completed");
});

test("the launch closes stdin before any event is read", async () => {
  const process = fakeProcess();
  const adapter = adapterOver(process);

  const started = await adapter.start(startInput);

  assert.equal(started.ok, true);
  if (!started.ok) return;
  assert.equal(process.calls.filter((call) => call === "endInput").length, 1);
  // `codex exec` waits for EOF, so the close cannot be a reaction to an event:
  // it happened before the adapter read a single chunk of stdout.
  assert.equal(process.calls[0], "endInput");

  process.feed({ type: "turn.started" });
  process.feed({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } });
  process.end(0);
  assert.equal((await collect(adapter.events(started.value))).at(-1)?.agentState, "completed");
});

test("a rejected stdin close does not fail the start", async () => {
  const process = fakeProcess({ failEndInput: true });
  const adapter = adapterOver(process);

  const started = await adapter.start(startInput);

  assert.equal(started.ok, true);
  assert.equal(process.calls.filter((call) => call === "endInput").length, 1);
  process.end(0);
});

const MCP_SERVERS = [
  { name: "codehaven", command: "node", args: ["server.js"] },
  { name: "aux_server-1", command: "python3", args: ["aux.py", "--flag"] },
];

test("start adds one -c command/args pair per MCP server", async () => {
  const process = fakeProcess();
  const { port, launches } = portOf([process]);
  const adapter = createCodexAdapter({
    process: port,
    platform: "linux",
    executablePath: "/usr/bin/codex",
    fileExists: () => true,
  });
  const started = await adapter.start({ ...startInput, mcpServers: MCP_SERVERS });
  assert.equal(started.ok, true);
  assert.deepEqual(launches[0]?.args, [
    "exec",
    "--json",
    "-s",
    "workspace-write",
    "-c",
    'mcp_servers.codehaven.command="node"',
    "-c",
    'mcp_servers.codehaven.args=["server.js"]',
    "-c",
    'mcp_servers.aux_server-1.command="python3"',
    "-c",
    'mcp_servers.aux_server-1.args=["aux.py","--flag"]',
    "--",
    "approved memory instructions",
  ]);
  if (started.ok) await adapter.stop({ run: started.value });
});

test("an invalid MCP server name refuses the start and launches nothing", async () => {
  const process = fakeProcess();
  const { port, launches } = portOf([process]);
  const adapter = createCodexAdapter({
    process: port,
    platform: "linux",
    executablePath: "/usr/bin/codex",
    fileExists: () => true,
  });
  const result = await adapter.start({
    ...startInput,
    mcpServers: [{ name: "a.b", command: "node", args: [] }],
  });
  assert.deepEqual(result, { ok: false, reason: "invalid_input" });
  assert.equal(launches.length, 0, "no provider process is launched");
});
