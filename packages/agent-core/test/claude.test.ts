import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { type AgentEvent, agentEventSchema } from "@codehaven/contracts";
import { createClaudeAdapter, resolveClaudeExecutable } from "../src/claude.ts";
import type { AgentProcess, AgentProcessLaunch, AgentProcessPort } from "../src/process.ts";

const LANE_ID = "66666666-6666-4666-8666-666666666666" as never;
const AT = "2026-10-29T00:00:00.000Z";

type FakeProcess = AgentProcess & {
  /** Write raw text to stdout — not necessarily JSON, so the framing is testable. */
  readonly feed: (line: string) => void;
  readonly frame: (value: unknown) => void;
  readonly end: () => void;
  readonly writes: string[];
  readonly stopped: () => boolean;
  /** Ordered trace: one `"read"` per stdout read and one `"endInput"` per close. */
  readonly calls: string[];
};

const fakeProcess = (options: { readonly failEndInput?: boolean } = {}): FakeProcess => {
  const values: string[] = [];
  const waiters: Array<(result: IteratorResult<string>) => void> = [];
  const calls: string[] = [];
  let ended = false;
  let didStop = false;
  const feed = (line: string): void => {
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
    frame: (value) => feed(`${JSON.stringify(value)}\n`),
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
    wait: async () => new Promise(() => undefined),
    stop: async () => {
      didStop = true;
      end();
      return { exitCode: null, signal: "SIGTERM" };
    },
  };
};

const harness = (process: FakeProcess) => {
  const launches: AgentProcessLaunch[] = [];
  const port: AgentProcessPort = {
    launch: async (launch) => {
      launches.push({ ...launch, args: [...launch.args], env: { ...launch.env } });
      return process;
    },
  };
  const adapter = createClaudeAdapter({
    process: port,
    platform: "linux",
    executablePath: "/usr/local/bin/claude",
    fileExists: () => true,
    detectionCwd: "/workspace",
    now: () => new Date(AT),
  });
  return { adapter, launches };
};

const collect = async (events: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> => {
  const result: AgentEvent[] = [];
  for await (const item of events) result.push(item);
  return result;
};

const startInput = {
  laneId: LANE_ID,
  workspaceRoot: "/workspace",
  instructions: "approved memory instructions",
};

const INIT = {
  type: "system",
  subtype: "init",
  session_id: "provider-secret-session-id",
  claude_code_version: "2.1.309",
  model: "claude-sonnet-5",
  permissionMode: "acceptEdits",
};

const RESULT_SUCCESS = {
  type: "result",
  subtype: "success",
  is_error: false,
  session_id: "provider-secret-session-id",
  result: "private assistant answer",
  permission_denials: [],
};

test("detect asks the documented version command and reports what it printed", async () => {
  const probe = fakeProcess();
  const { adapter, launches } = harness(probe);
  probe.feed("\n");
  // A chunk boundary in the middle of the version: the line is reassembled.
  probe.feed("2.1.");
  probe.feed("309 (Claude Code)\n");
  assert.deepEqual(await adapter.detect(), { available: true, version: "2.1.309" });
  assert.deepEqual(launches[0], {
    executable: "/usr/local/bin/claude",
    args: ["--version"],
    cwd: "/workspace",
    env: {},
  });
  assert.equal(probe.stopped(), true, "the probe process is not left running");
  const manifest = await adapter.capabilities();
  assert.equal(manifest.providerId, "claude-code");
  assert.equal(manifest.providerVersion, "2.1.309");
});

test("detect never guesses a version, and refuses a missing binary or a cmd shim", async () => {
  const probe = fakeProcess();
  const { adapter } = harness(probe);
  probe.feed("not a version\n");
  assert.deepEqual(await adapter.detect(), { available: true });
  assert.equal((await adapter.capabilities()).providerVersion, "unknown");
  assert.equal(
    resolveClaudeExecutable({ platform: "win32", executablePath: "C:\\npm\\claude.cmd" }),
    undefined,
  );
  assert.equal(
    resolveClaudeExecutable({
      platform: "linux",
      env: { PATH: "/usr/bin" },
      fileExists: () => false,
    }),
    undefined,
  );
});

test("a documented stream maps to normalized events and never carries transcript text", async () => {
  const process = fakeProcess();
  const { adapter, launches } = harness(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;

  assert.deepEqual(launches[0], {
    executable: "/usr/local/bin/claude",
    args: [
      "--print",
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      "acceptEdits",
      "approved memory instructions",
    ],
    cwd: "/workspace",
    env: {},
  });

  process.frame(INIT);
  process.frame({
    type: "assistant",
    message: {
      content: [
        { type: "thinking", thinking: "private reasoning" },
        { type: "text", text: "private assistant text" },
        { type: "tool_use", id: "tool-1", name: "Bash", input: { command: "secret" } },
      ],
    },
  });
  process.frame({
    type: "assistant",
    message: {
      content: [
        {
          type: "tool_use",
          id: "tool-2",
          name: "Edit",
          input: { file_path: "/workspace/src/index.ts", old_string: "a", new_string: "b" },
        },
        {
          type: "tool_use",
          id: "tool-3",
          name: "Write",
          input: { file_path: "src/new.ts", content: "private content" },
        },
        {
          type: "tool_use",
          id: "tool-4",
          name: "Write",
          input: { file_path: "/workspace/../escape.ts", content: "x" },
        },
        {
          type: "tool_use",
          id: "tool-5",
          name: "Read",
          input: { file_path: "/workspace/src/read-only.ts" },
        },
      ],
    },
  });
  process.frame({
    type: "user",
    message: { content: [{ type: "tool_result", content: "private" }] },
  });
  process.frame({
    type: "system",
    subtype: "permission_denied",
    tool_name: "Bash",
    message: "private",
  });
  process.frame(RESULT_SUCCESS);

  const events = await collect(adapter.events(started.value));
  for (const item of events) agentEventSchema.parse(item);
  assert.deepEqual(events, [
    { type: "session_started", agentState: "running", occurredAt: AT },
    { type: "progress_summary", agentState: "running", occurredAt: AT },
    {
      type: "files_changed",
      agentState: "running",
      occurredAt: AT,
      changedPaths: ["src/index.ts", "src/new.ts"],
    },
    {
      type: "status_changed",
      agentState: "running",
      occurredAt: AT,
      detail: "a tool call was denied",
    },
    { type: "session_finished", agentState: "completed", occurredAt: AT },
  ]);
  const serialized = JSON.stringify(events);
  for (const secret of ["private", "secret", "tool_use", "tool_result", "thinking"]) {
    assert.equal(serialized.includes(secret), false, `${secret} never travels`);
  }
  assert.equal(started.value.runId.includes("provider-secret-session-id"), false);
});

test("a retrying provider is a status fact, not silence", async () => {
  const process = fakeProcess();
  const { adapter } = harness(process);
  const started = await adapter.start(startInput);
  if (!started.ok) throw new Error("the run must start");
  process.frame(INIT);
  // A retry is the difference between "waiting" and "hung": the envelope is a
  // documented status frame, so it is stated and its `error` text is not.
  process.frame({
    type: "system",
    subtype: "api_retry",
    attempt: 3,
    max_retries: 10,
    retry_delay_ms: 2026,
    error: "private upstream text",
    session_id: "provider-secret-session-id",
  });
  // The counters are optional in the documented envelope; without them the fact
  // is still stated, and no number is invented.
  process.frame({ type: "system", subtype: "api_retry" });
  process.frame(RESULT_SUCCESS);

  const events = await collect(adapter.events(started.value));
  for (const item of events) agentEventSchema.parse(item);
  assert.deepEqual(events, [
    { type: "session_started", agentState: "running", occurredAt: AT },
    {
      type: "status_changed",
      agentState: "running",
      occurredAt: AT,
      detail: "the provider is retrying (attempt 3 of 10)",
    },
    {
      type: "status_changed",
      agentState: "running",
      occurredAt: AT,
      detail: "the provider is retrying",
    },
    { type: "session_finished", agentState: "completed", occurredAt: AT },
  ]);
  assert.equal(JSON.stringify(events).includes("private upstream text"), false);
});

test("an error result is a provider-reported failure, then a finish", async () => {
  const process = fakeProcess();
  const { adapter } = harness(process);
  const started = await adapter.start(startInput);
  if (!started.ok) throw new Error("the run must start");
  process.frame(INIT);
  process.frame({
    type: "result",
    subtype: "error_max_turns",
    is_error: true,
    session_id: "provider-secret-session-id",
    errors: ["private error text"],
  });
  const events = await collect(adapter.events(started.value));
  assert.deepEqual(
    events.map((item) => [item.type, item.agentState]),
    [
      ["session_started", "running"],
      ["session_error", "failed"],
      ["session_finished", "failed"],
    ],
  );
  assert.equal(JSON.stringify(events).includes("private"), false);
});

test("a stream that ends without a result is a crash: an error and no finish", async () => {
  const process = fakeProcess();
  const { adapter } = harness(process);
  const started = await adapter.start(startInput);
  if (!started.ok) throw new Error("the run must start");
  process.frame(INIT);
  process.frame({ type: "assistant", message: { content: [{ type: "text", text: "half" }] } });
  process.end();
  const events = await collect(adapter.events(started.value));
  assert.deepEqual(
    events.map((item) => item.type),
    ["session_started", "progress_summary", "session_error"],
  );
  assert.equal(
    events.some((item) => item.type === "session_finished"),
    false,
  );
});

test("a line that is not JSON is a protocol crash, not a lost event", async () => {
  const process = fakeProcess();
  const { adapter } = harness(process);
  const started = await adapter.start(startInput);
  if (!started.ok) throw new Error("the run must start");
  process.frame(INIT);
  process.feed("not json at all\n");
  process.frame(RESULT_SUCCESS);
  const events = await collect(adapter.events(started.value));
  assert.deepEqual(
    events.map((item) => item.type),
    ["session_started", "session_error"],
  );
  assert.equal(JSON.stringify(events).includes("not json at all"), false);
});

test("stop terminates the process and is never reported graceful", async () => {
  const process = fakeProcess();
  const { adapter } = harness(process);
  const started = await adapter.start(startInput);
  if (!started.ok) throw new Error("the run must start");
  const events: AgentEvent[] = [];
  const collected = (async () => {
    for await (const item of adapter.events(started.value)) events.push(item);
  })();

  assert.deepEqual(await adapter.stop({ run: started.value }), {
    ok: true,
    value: { runId: started.value.runId, state: "cancelled", graceful: false },
  });
  assert.equal(process.stopped(), true);
  await collected;
  assert.deepEqual(
    events.map((item) => [item.type, item.agentState]),
    [
      ["session_started", "running"],
      ["session_finished", "cancelled"],
    ],
  );
  assert.deepEqual(await adapter.stop({ run: started.value }), {
    ok: false,
    reason: "already_finished",
  });
});

test("a completed run refuses a stop and keeps its completion", async () => {
  const process = fakeProcess();
  const { adapter } = harness(process);
  const started = await adapter.start(startInput);
  if (!started.ok) throw new Error("the run must start");
  process.frame(RESULT_SUCCESS);
  const events = await collect(adapter.events(started.value));
  assert.equal(events.at(-1)?.agentState, "completed");
  assert.deepEqual(await adapter.stop({ run: started.value }), {
    ok: false,
    reason: "already_finished",
  });
  assert.equal(process.stopped(), false);
});

test("no message can be delivered mid-run, and an unknown run is refused", async () => {
  const process = fakeProcess();
  const { adapter } = harness(process);
  const started = await adapter.start(startInput);
  if (!started.ok) throw new Error("the run must start");

  assert.deepEqual(
    await adapter.send({
      run: started.value,
      message: { kind: "approval", approvalId: "approval", decision: "approve" },
    }),
    { ok: false, reason: "unsupported_capability" },
  );
  assert.deepEqual(
    await adapter.send({ run: started.value, message: { kind: "text", text: "more" } }),
    { ok: false, reason: "unsupported_capability" },
  );
  assert.deepEqual(process.writes, [], "nothing is written to a stdin nobody reads");

  assert.deepEqual(
    await adapter.send({ run: { runId: "other" }, message: { kind: "text", text: "x" } }),
    { ok: false, reason: "unknown_run" },
  );
  assert.deepEqual(await adapter.stop({ run: { runId: "other" } }), {
    ok: false,
    reason: "unknown_run",
  });
  assert.throws(() => adapter.events({ runId: "other" }), /unknown agent run/);
});

test("resume passes the provider's session id and refuses what it cannot resume", async () => {
  const first = fakeProcess();
  const second = fakeProcess();
  const launches: AgentProcessLaunch[] = [];
  let calls = 0;
  const adapter = createClaudeAdapter({
    process: {
      launch: async (launch) => {
        launches.push({ ...launch, args: [...launch.args], env: { ...launch.env } });
        calls += 1;
        return calls === 1 ? first : second;
      },
    },
    platform: "linux",
    executablePath: "/usr/local/bin/claude",
    fileExists: () => true,
  });

  const started = await adapter.start(startInput);
  if (!started.ok) throw new Error("the run must start");
  first.frame(INIT);
  first.frame(RESULT_SUCCESS);
  await collect(adapter.events(started.value));

  const resumed = await adapter.start({
    ...startInput,
    model: "claude-sonnet-5",
    resume: { fromRunId: started.value.runId },
  });
  assert.equal(resumed.ok, true);
  assert.deepEqual(launches[1]?.args, [
    "--print",
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    "acceptEdits",
    "--model",
    "claude-sonnet-5",
    "--resume",
    "provider-secret-session-id",
    "approved memory instructions",
  ]);

  assert.deepEqual(await adapter.start({ ...startInput, resume: { fromRunId: "never" } }), {
    ok: false,
    reason: "unknown_run",
  });

  // A run that died before `system/init` never reported a session id: there is
  // nothing to resume, and starting fresh would be a different conversation.
  const crashed = fakeProcess();
  const crashingAdapter = createClaudeAdapter({
    process: { launch: async () => crashed },
    platform: "linux",
    executablePath: "/usr/local/bin/claude",
    fileExists: () => true,
  });
  const crashedRun = await crashingAdapter.start(startInput);
  if (!crashedRun.ok) throw new Error("the run must start");
  crashed.end();
  await collect(crashingAdapter.events(crashedRun.value));
  assert.deepEqual(
    await crashingAdapter.start({ ...startInput, resume: { fromRunId: crashedRun.value.runId } }),
    { ok: false, reason: "invalid_input" },
  );
});

test("a provider that cannot be launched is not available, never a started run", async () => {
  const adapter = createClaudeAdapter({
    process: {
      launch: async () => {
        throw new Error("spawn failed");
      },
    },
    platform: "linux",
    executablePath: "/usr/local/bin/claude",
    fileExists: () => true,
  });
  assert.deepEqual(await adapter.detect(), { available: false });
  assert.deepEqual(await adapter.start(startInput), { ok: false, reason: "not_available" });
});

test("the launch closes stdin before any event is read", async () => {
  const process = fakeProcess();
  const { adapter } = harness(process);

  const started = await adapter.start(startInput);

  assert.equal(started.ok, true);
  if (!started.ok) return;
  assert.equal(process.calls.filter((call) => call === "endInput").length, 1);
  // `claude -p` waits out a timeout on an open pipe, so the close cannot be a
  // reaction to an event: it happened before a single chunk of stdout was read.
  assert.equal(process.calls[0], "endInput");

  process.frame(INIT);
  process.frame(RESULT_SUCCESS);
  process.end();
  assert.equal((await collect(adapter.events(started.value))).at(-1)?.agentState, "completed");
});

test("a rejected stdin close does not fail the start", async () => {
  const process = fakeProcess({ failEndInput: true });
  const { adapter } = harness(process);

  const started = await adapter.start(startInput);

  assert.equal(started.ok, true);
  assert.equal(process.calls.filter((call) => call === "endInput").length, 1);
  process.end();
});

test("Claude browser tool use emits start and matching result emits finish", async () => {
  const process = fakeProcess();
  const { adapter } = harness(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  process.frame({ type: "assistant", message: { content: [{
    type: "tool_use", id: "browser-call-1", name: "mcp__browser_use__open", input: { url: "https://private.test" },
  }, {
    type: "tool_use", id: "build-call-1", name: "Bash", input: { command: "npm run build" },
  }] } });
  process.frame({ type: "user", message: { content: [{
    type: "tool_result", tool_use_id: "browser-call-1", content: "private page text",
  }] } });
  process.frame(RESULT_SUCCESS);
  const events = await collect(adapter.events(started.value));
  assert.deepEqual(events.filter((item) => item.type === "browser_activity").map((item) => item.browserActivity), ["started", "finished"]);
  assert.equal(JSON.stringify(events).includes("private"), false);
});

test("overlapping Claude browser tools stay active until the last result", async () => {
  const process = fakeProcess();
  const { adapter } = harness(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  process.frame({ type: "assistant", message: { content: [
    { type: "tool_use", id: "browser-A", name: "mcp__browser_use__open", input: {} },
    { type: "tool_use", id: "browser-B", name: "mcp__browser_use__open", input: {} },
  ] } });
  process.frame({ type: "user", message: { content: [
    { type: "tool_result", tool_use_id: "browser-A", content: "" },
  ] } });
  process.frame({ type: "user", message: { content: [
    { type: "tool_result", tool_use_id: "browser-B", content: "" },
  ] } });
  process.frame(RESULT_SUCCESS);
  const events = await collect(adapter.events(started.value));
  assert.deepEqual(events.filter((item) => item.type === "browser_activity").map((item) => item.browserActivity), ["started", "finished"]);
});

test("Claude reports browser activity and file changes from one assistant message", async () => {
  const process = fakeProcess();
  const { adapter } = harness(process);
  const started = await adapter.start(startInput);
  assert.equal(started.ok, true);
  if (!started.ok) return;
  process.frame({ type: "assistant", message: { content: [
    { type: "tool_use", id: "browser-call-mixed", name: "mcp__browser_use__open", input: { url: "https://private.test" } },
    { type: "tool_use", id: "write-call-mixed", name: "Write", input: { file_path: "/workspace/src/changed.ts", content: "private file text" } },
  ] } });
  process.frame(RESULT_SUCCESS);
  const events = await collect(adapter.events(started.value));
  assert.deepEqual(events.filter((item) => item.type === "browser_activity").map((item) => item.browserActivity), ["started"]);
  assert.deepEqual(events.filter((item) => item.type === "files_changed").flatMap((item) => item.changedPaths ?? []), ["src/changed.ts"]);
  assert.equal(events.filter((item) => item.type === "progress_summary").length, 0);
  const serialized = JSON.stringify(events);
  for (const secret of ["private.test", "private file text", "browser-call-mixed"]) {
    assert.equal(serialized.includes(secret), false);
  }
});

const MCP_SERVERS = [
  {
    name: "codehaven",
    command: "node",
    args: ["/srv/mcp/server.js", "--config", "/srv/mcp/config.json"],
  },
];

/** A throwaway root the adapter writes its per-run config under. */
const withTempRoot = async (work: (root: string) => Promise<void>): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "codehaven-claude-test-"));
  try {
    await work(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

/** An adapter whose MCP config root is the test's own temporary directory. */
const mcpHarness = (process: FakeProcess, mcpConfigRoot: string) => {
  const launches: AgentProcessLaunch[] = [];
  const adapter = createClaudeAdapter({
    process: {
      launch: async (launch) => {
        launches.push({ ...launch, args: [...launch.args], env: { ...launch.env } });
        return process;
      },
    },
    platform: "linux",
    executablePath: "/usr/local/bin/claude",
    fileExists: () => true,
    detectionCwd: "/workspace",
    now: () => new Date(AT),
    mcpConfigRoot,
  });
  return { adapter, launches };
};

test("a run with MCP servers writes a per-run config and passes --mcp-config", async () => {
  await withTempRoot(async (root) => {
    const process = fakeProcess();
    const { adapter, launches } = mcpHarness(process, root);
    const started = await adapter.start({ ...startInput, mcpServers: MCP_SERVERS });
    assert.equal(started.ok, true);
    if (!started.ok) return;

    const args = launches[0]?.args ?? [];
    const flagIndex = args.indexOf("--mcp-config");
    assert.ok(flagIndex >= 0, "--mcp-config is present in argv");
    const configPath: string = args[flagIndex + 1] ?? "";
    assert.notEqual(configPath, "", "the config path is an argument");
    const configDir = dirname(configPath);

    // A fresh per-run directory under the configured root — never the person's
    // home or `.claude` configuration directory.
    assert.ok(configDir.startsWith(root), "the config directory is under mcpConfigRoot");
    assert.match(basename(configDir), /^codehaven-claude-mcp-/, "a fresh per-run directory");
    assert.equal(
      configPath.startsWith(join(homedir(), ".claude")),
      false,
      "nothing is written into ~/.claude",
    );
    assert.equal(
      configPath.split(/[\\/]/).includes(".claude"),
      false,
      "no .claude path segment is used",
    );

    const raw = await readFile(configPath, "utf8");
    const config = JSON.parse(raw) as {
      mcpServers: Record<string, { command: string; args: string[] }>;
    };
    assert.deepEqual(config, {
      mcpServers: {
        codehaven: {
          command: "node",
          args: ["/srv/mcp/server.js", "--config", "/srv/mcp/config.json"],
        },
      },
    });
    assert.equal(raw.includes("token"), false, "no token travels in the config file");
    assert.deepEqual(Object.keys(config.mcpServers.codehaven ?? {}).sort(), ["args", "command"]);
    assert.equal(
      (await readdir(configDir)).includes("mcp.json"),
      true,
      "the file exists while the run is live",
    );

    await adapter.stop({ run: started.value });
    assert.equal(
      existsSync(configDir),
      false,
      "the per-run directory is removed when the run ends",
    );
  });
});

test("an invalid MCP server name refuses the start and writes no config", async () => {
  await withTempRoot(async (root) => {
    const process = fakeProcess();
    const { adapter, launches } = mcpHarness(process, root);
    const result = await adapter.start({
      ...startInput,
      mcpServers: [{ name: "a.b", command: "node", args: [] }],
    });
    assert.deepEqual(result, { ok: false, reason: "invalid_input" });
    assert.equal(launches.length, 0, "no provider process is launched");
    assert.deepEqual(await readdir(root), [], "no per-run directory is created");
  });
});

test("an MCP config root that cannot be written refuses the start", async () => {
  await withTempRoot(async (root) => {
    const blocker = join(root, "not-a-directory");
    await writeFile(blocker, "x", "utf8");
    const process = fakeProcess();
    const { adapter, launches } = mcpHarness(process, blocker);
    const result = await adapter.start({ ...startInput, mcpServers: MCP_SERVERS });
    assert.deepEqual(result, { ok: false, reason: "invalid_input" });
    assert.equal(launches.length, 0, "no provider process is launched");
  });
});
