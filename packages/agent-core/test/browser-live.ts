import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { type AgentEvent, agentEventSchema, createLogger } from "@codehaven/contracts";
import { createAgentProcessPort } from "../../../apps/local-agent-bridge/src/agent-process.ts";
import { ProcessRegistry } from "../../../apps/local-agent-bridge/src/process-registry.ts";
import { createCodexAdapter, resolveCodexExecutable } from "../src/codex.ts";
import type { AgentProcessLaunch, AgentProcessPort } from "../src/process.ts";

/**
 * The deliberate live probe that turns `browser_activity` from "tested" into
 * "seen", NOT part of the default suite.
 *
 *   node --test packages/agent-core/test/browser-live.ts
 *
 * The classifier, the durable event and the surface were each proven separately
 * (unit tests, a live BFF → API → Postgres replay, and a rendered screenshot).
 * What had never happened is the thing they exist for: a **real browser harness
 * driven by a real provider**, whose tool call reaches
 * `packages/agent-core/src/browser-activity.ts` and comes out as a
 * `browser_activity` event pair.
 *
 * This probe runs Codex with one MCP server — Playwright MCP — and asks for one
 * page. It spends the credentials of whoever runs it.
 */

const LANE_ID = "77777777-7777-4777-8777-777777777777" as never;
const LIVE_TIMEOUT_MS = 240_000;

/** Distinctive enough that seeing it in an event would be a leak, not a coincidence. */
const PAGE_TITLE = "CodeHaven Probe Marker";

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
 * The Playwright MCP CLI, or a failure — a missing prerequisite is never a skip.
 *
 * `@playwright/mcp` is a harness the probe drives, not a dependency of this
 * repository (AGENTS.md §5.2): it is resolved from an explicit path or from the
 * local npm `_npx` cache that `npx --yes @playwright/mcp@…` fills. The binary is
 * invoked as `node cli.js`, never through `npx`, because a Windows `.cmd` shim
 * cannot be spawned without a shell.
 */
const resolvePlaywrightMcp = (): string => {
  const explicit = process.env.CODEHAVEN_PLAYWRIGHT_MCP_CLI;
  if (explicit !== undefined && explicit !== "") {
    if (!existsSync(explicit)) {
      throw new Error(`CODEHAVEN_PLAYWRIGHT_MCP_CLI does not exist: ${explicit}`);
    }
    return explicit;
  }
  const cache = process.env.npm_config_cache ?? path.join(process.env.LOCALAPPDATA ?? "", "npm-cache");
  const npx = path.join(cache, "_npx");
  const candidates = existsSync(npx) ? readdirSync(npx) : [];
  for (const entry of candidates) {
    const cli = path.join(npx, entry, "node_modules", "@playwright", "mcp", "cli.js");
    if (existsSync(cli)) return cli;
  }
  throw new Error(
    "Playwright MCP prerequisite unavailable: run `npx --yes @playwright/mcp@0.0.84 --help` once, or set CODEHAVEN_PLAYWRIGHT_MCP_CLI to its cli.js",
  );
};

/** A Git repository, because Codex refuses to run outside one. */
const workspace = (t: TestContext): string => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-browser-live-"));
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

/** The real Codex binary, or a failure. */
const requireExecutable = (): string => {
  const override = process.env.CODEHAVEN_CODEX_EXECUTABLE;
  const executable = resolveCodexExecutable({
    platform: process.platform,
    env: process.env,
    ...(override === undefined ? {} : { executablePath: override }),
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
  const adapter = createCodexAdapter({
    process: processPort,
    platform: process.platform,
    executablePath: requireExecutable(),
    fileExists: () => true,
    env: declaredEnv(),
  });
  return { adapter, launches, root };
};

test("a real Playwright MCP tool call lights the browser-activity pair", async (t) => {
  const { adapter, launches, root } = liveAdapter(t);
  const mcpCli = resolvePlaywrightMcp();

  const started = await adapter.start({
    laneId: LANE_ID,
    workspaceRoot: root,
    instructions: [
      `Use the playwright server's browser_navigate tool to open data:text/html,<title>${PAGE_TITLE}</title><h1>marker</h1>.`,
      "Then call browser_snapshot for the same server and confirm the page title.",
      "Use no other tool, and do not read or write files.",
    ].join(" "),
    mcpServers: [
      { name: "playwright", command: process.execPath, args: [mcpCli, "--headless", "--isolated"] },
    ],
  });
  assert.equal(started.ok, true);
  if (!started.ok) return;

  const eventsPromise = collectEvents(adapter.events(started.value));
  let events: AgentEvent[];
  try {
    events = await withTimeout(eventsPromise, "Codex did not finish the browser live run");
  } catch (error) {
    await adapter.stop({ run: started.value });
    await eventsPromise.catch(() => undefined);
    throw error;
  }
  for (const event of events) agentEventSchema.parse(event);

  // The launch declared the server by name, as the config override the adapter
  // documents. Nothing merged the parent's configuration into it.
  const args = launches[0]?.args ?? [];
  assert.ok(
    args.some((arg) => arg.startsWith("mcp_servers.playwright.command=")),
    "the launch configured the playwright server",
  );

  // One pair per harness tool call: the prompt asks for two (navigate, then
  // snapshot), so two pairs is the expected shape. What must hold either way is
  // that the badge alternates — it rises, falls, and never doubles up.
  const transitions = events
    .filter((event) => event.type === "browser_activity")
    .map((event) => event.browserActivity);
  assert.ok(transitions.length >= 2, "the harness lit the badge at all");
  assert.equal(transitions.length % 2, 0, "every start has a matching finish");
  assert.deepEqual(
    transitions,
    Array.from({ length: transitions.length / 2 }, () => ["started", "finished"]).flat(),
    `the observed stream lit the pair: ${JSON.stringify(events)}`,
  );

  // The run also had to finish: a badge on a run that died proves less.
  assert.deepEqual(
    [events.at(-1)?.type, events.at(-1)?.agentState],
    ["session_finished", "completed"],
  );

  // The page's title is transcript. An event that carried it would be forwarding
  // page content off the machine (AGENTS.md §5.3).
  assert.equal(JSON.stringify(events).includes(PAGE_TITLE), false);

  // What the run actually produced, for the evidence bundle to quote: types and
  // transitions only, never an event's text.
  console.log(
    `observed: ${events
      .map((event) =>
        event.type === "browser_activity" ? `${event.type}(${event.browserActivity})` : event.type,
      )
      .join(" -> ")}`,
  );
});
