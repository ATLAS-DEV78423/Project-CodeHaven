/// <reference types="node" />
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import {
  type AgentCapabilities,
  type AgentCapabilityManifest,
  type AgentEvent,
  type AgentState,
  repoRelativePathSchema,
} from "@codehaven/contracts";
import { type AcpClient, type AcpNotification, createAcpClient } from "./acp.ts";
import type {
  AgentAdapter,
  AgentDetection,
  AgentMcpServer,
  AgentMessage,
  AgentOutcome,
  AgentRun,
  AgentStartInput,
  AgentStopResult,
} from "./adapter.ts";
import { mcpServerNamesAreValid } from "./adapter.ts";
import { createBrowserActivityTracker, isBrowserActivitySignal } from "./browser-activity.ts";
import type { AgentProcess, AgentProcessPort } from "./process.ts";

type Platform = "win32" | "linux" | "darwin" | string;

export type OpenCodeExecutableOptions = {
  readonly platform?: Platform;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly executablePath?: string;
  readonly fileExists?: (path: string) => boolean;
};

export type OpenCodeAdapterOptions = OpenCodeExecutableOptions & {
  readonly process: AgentProcessPort;
  readonly now?: () => Date;
  /** How long the provider gets to acknowledge `session/cancel` before it is killed. */
  readonly cancelTimeoutMs?: number;
};

const defaultCapabilities: AgentCapabilities = {
  structuredEvents: true,
  approvals: false,
  cancellation: true,
  resume: true,
  hooks: false,
  modelSelection: true,
  transcriptExport: false,
  localOnly: true,
  memoryContext: false,
  structuredMemoryProposals: false,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** How long a provider gets to acknowledge `session/cancel` before it is killed. */
const CANCEL_ACK_TIMEOUT_MS = 5_000;

const pathJoin = (platform: Platform, ...parts: string[]): string => {
  if (platform === "win32") {
    const first = parts[0] ?? "";
    return parts
      .slice(1)
      .reduce((value, part) => `${value}\\${part}`, first.replace(/[\\/]+$/, ""));
  }
  return parts.join("/").replace(/\/+/g, "/");
};

/** Resolve only the real executable, never the npm `.cmd` shim. */
export const resolveOpenCodeExecutable = (
  options: OpenCodeExecutableOptions = {},
): string | undefined => {
  const platform = options.platform ?? "linux";
  const candidate =
    options.executablePath ??
    (platform === "win32"
      ? pathJoin(
          platform,
          options.env?.APPDATA ?? "",
          "npm",
          "node_modules",
          "@opencode",
          "cli",
          "bin",
          "opencode.exe",
        )
      : "opencode");
  if (candidate.length === 0 || candidate.toLowerCase().endsWith(".cmd")) return undefined;
  const fileExists = options.fileExists ?? existsSync;
  if (candidate === "opencode") {
    const pathValue = options.env?.PATH ?? process.env.PATH ?? "";
    for (const directory of pathValue.split(delimiter)) {
      if (directory === "") continue;
      const resolved = join(directory, candidate);
      if (fileExists(resolved)) return resolved;
    }
    return undefined;
  }
  if (!fileExists(candidate)) return undefined;
  return candidate;
};

type EventQueue = {
  readonly push: (event: AgentEvent) => void;
  readonly close: () => void;
  readonly events: AsyncIterable<AgentEvent>;
};

const createEventQueue = (): EventQueue => {
  const buffer: AgentEvent[] = [];
  const waiters: Array<(result: IteratorResult<AgentEvent>) => void> = [];
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    while (waiters.length > 0) waiters.shift()?.({ value: undefined, done: true });
  };
  return {
    push: (event) => {
      if (closed) return;
      const waiter = waiters.shift();
      if (waiter) waiter({ value: event, done: false });
      else buffer.push(event);
    },
    close,
    events: {
      [Symbol.asyncIterator]: () => ({
        next: async (): Promise<IteratorResult<AgentEvent>> => {
          const value = buffer.shift();
          if (value !== undefined) return { value, done: false };
          if (closed) return { value: undefined, done: true };
          return new Promise((resolve) => waiters.push(resolve));
        },
      }),
    },
  };
};

type RunState = {
  readonly run: AgentRun;
  readonly client: AcpClient;
  readonly process: AgentProcess;
  readonly sessionId: string;
  readonly queue: EventQueue;
  readonly browserActivity: ReturnType<typeof createBrowserActivityTracker>;
  terminal: boolean;
  /** The state the run ended in, once it reached one. `undefined` while running. */
  endedAs: AgentState | undefined;
  /** Resolves when the run reached a terminal state, whoever ended it. */
  readonly settled: Promise<void>;
  readonly settle: () => void;
};

const deferred = (): { readonly promise: Promise<void>; readonly resolve: () => void } => {
  let resolve: () => void = () => {
    // Replaced by the executor below before anything can await it.
  };
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

/** Terminal state recorded once; a second caller cannot relabel a finished run. */
const finishAs = (state: RunState, agentState: AgentState | undefined): void => {
  state.terminal = true;
  state.endedAs = agentState;
  state.settle();
};

const timestamp = (now: () => Date): string => now().toISOString();

const event = (
  now: () => Date,
  type: AgentEvent["type"],
  agentState: AgentEvent["agentState"],
  extra: { readonly changedPaths?: readonly string[]; readonly browserActivity?: "started" | "finished" } = {},
): AgentEvent => ({
  type,
  agentState,
  occurredAt: timestamp(now),
  ...(extra.changedPaths === undefined ? {} : { changedPaths: [...extra.changedPaths] }),
  ...(extra.browserActivity === undefined ? {} : { browserActivity: extra.browserActivity }),
});

const updateOf = (notification: AcpNotification): Record<string, unknown> | undefined => {
  if (notification.method !== "session/update" || !isRecord(notification.params)) return undefined;
  const update = notification.params.update;
  if (isRecord(update)) return update;
  return notification.params;
};

const validPaths = (update: Record<string, unknown>): string[] => {
  const locations = update.locations;
  if (!Array.isArray(locations)) return [];
  const result: string[] = [];
  for (const location of locations) {
    const path =
      isRecord(location) && typeof location.path === "string" ? location.path : undefined;
    if (path !== undefined && repoRelativePathSchema.safeParse(path).success) result.push(path);
  }
  return [...new Set(result)];
};

const initializeParams = {
  protocolVersion: 1,
  clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true },
};

const sessionResult = (value: unknown): { readonly sessionId: string } | undefined => {
  if (!isRecord(value) || typeof value.sessionId !== "string" || value.sessionId.length === 0)
    return undefined;
  return { sessionId: value.sessionId };
};

const providerVersion = (value: unknown): string | undefined => {
  if (
    !isRecord(value) ||
    !isRecord(value.agentInfo) ||
    typeof value.agentInfo.version !== "string"
  ) {
    return undefined;
  }
  return value.agentInfo.version.slice(0, 64) || undefined;
};

const isDisconnect = (error: unknown): boolean =>
  error instanceof Error && error.message === "ACP transport disconnected";

/**
 * The MCP servers of a run, in the shape ACP's `session/new` and
 * `session/load` carry them.
 *
 * ACP's `McpServer` is `{ name, command, args, env }` — the same three
 * fields CodeHaven's `AgentMcpServer` has, plus the environment list. The
 * environment is empty on purpose: a launch declares its whole environment
 * and this server's configuration travels in a file's path, not in a variable
 * (AGENTS.md §5.3, `LAUNCH_ENV_ALLOWLIST` is closed).
 */
const acpMcpServers = (
  servers: readonly AgentMcpServer[] | undefined,
): Array<{ name: string; command: string; args: string[]; env: Array<{ name: string; value: string }> }> =>
  (servers ?? []).map((server) => ({
    name: server.name,
    command: server.command,
    args: [...server.args],
    env: [],
  }));

const mapUpdate = (update: Record<string, unknown>, now: () => Date, state: RunState): void => {
  const queue = state.queue;
  const kind = update.sessionUpdate;
  if (typeof kind !== "string" || kind === "agent_thought_chunk") return;
  if (kind === "user_message_chunk") return;
  if (kind === "tool_call" || kind === "tool_call_update") {
    const rawInput = isRecord(update.rawInput) ? update.rawInput : {};
    const signal = {
      ...(typeof update.title === "string" ? { title: update.title } : {}),
      ...(typeof update.kind === "string" ? { kind: update.kind } : {}),
      ...(typeof update.toolName === "string" ? { name: update.toolName } : {}),
      ...(typeof rawInput.command === "string" ? { command: rawInput.command } : {}),
    };
    if (isBrowserActivitySignal(signal) || typeof rawInput.url === "string") {
      const status = update.status;
      const id = typeof update.toolCallId === "string"
        ? update.toolCallId
        : `${typeof update.title === "string" ? update.title : ""}|${typeof update.kind === "string" ? update.kind : ""}|${typeof update.toolName === "string" ? update.toolName : ""}`;
      const transition = status === "completed" || status === "failed"
        ? state.browserActivity.finish(id)
        : state.browserActivity.start(id);
      if (transition !== undefined) queue.push(event(now, "browser_activity", "running", { browserActivity: transition }));
      return;
    }
  }
  const paths = validPaths(update);
  if (paths.length > 0) {
    queue.push(event(now, "files_changed", "running", { changedPaths: paths }));
    return;
  }
  switch (kind) {
    case "available_commands_update":
    case "tool_call_update":
    case "usage_update":
      queue.push(event(now, "status_changed", "running"));
      return;
    case "tool_call":
    case "agent_message_chunk":
      queue.push(event(now, "progress_summary", "running"));
      return;
    default:
      return;
  }
};

export const createOpenCodeAdapter = (options: OpenCodeAdapterOptions): AgentAdapter => {
  const now = options.now ?? (() => new Date());
  const runs = new Map<string, RunState>();
  let issued = 0;
  let detectedVersion: string | undefined;

  const detect = async (): Promise<AgentDetection> => {
    const executable = resolveOpenCodeExecutable(options);
    if (executable === undefined) return { available: false };
    return detectedVersion === undefined
      ? { available: true }
      : { available: true, version: detectedVersion };
  };

  const capabilities = async (): Promise<AgentCapabilityManifest> => ({
    providerId: "opencode",
    providerVersion: detectedVersion ?? "unknown",
    capabilities: { ...defaultCapabilities },
    detectedAt: timestamp(now),
  });

  const consume = async (state: RunState): Promise<void> => {
    try {
      for await (const notification of state.client.notifications) {
        const update = updateOf(notification);
        if (update !== undefined && !state.terminal) mapUpdate(update, now, state);
      }
      if (!state.terminal) {
        finishAs(state, "failed");
        state.queue.push(event(now, "session_error", "failed"));
        state.queue.close();
      } else {
        state.queue.close();
      }
    } catch {
      if (!state.terminal) {
        finishAs(state, "failed");
        state.queue.push(event(now, "session_error", "failed"));
        state.queue.close();
      } else {
        state.queue.close();
      }
    }
  };

  const prompt = async (state: RunState, text: string): Promise<void> => {
    try {
      const result = await state.client.request("session/prompt", {
        sessionId: state.sessionId,
        prompt: [{ type: "text", text }],
      });
      if (!state.terminal) {
        // ACP acknowledges `session/cancel` by settling this request with
        // `stopReason: "cancelled"` — that is the provider saying it stopped.
        const cancelled =
          isRecord(result) && typeof result.stopReason === "string"
            ? result.stopReason === "cancelled"
            : false;
        const agentState: AgentState = cancelled ? "cancelled" : "completed";
        finishAs(state, agentState);
        state.queue.push(event(now, "session_finished", agentState));
        state.client.close();
      }
    } catch (error) {
      if (!state.terminal) {
        finishAs(state, "failed");
        state.queue.push(event(now, "session_error", "failed"));
        if (!isDisconnect(error)) state.queue.push(event(now, "session_finished", "failed"));
        state.client.close();
      }
    }
  };

  const start = async (input: AgentStartInput): Promise<AgentOutcome<AgentRun>> => {
    if (input.model !== undefined && !defaultCapabilities.modelSelection) {
      return { ok: false, reason: "unsupported_capability" };
    }
    if (input.resume !== undefined && !defaultCapabilities.resume) {
      return { ok: false, reason: "unsupported_capability" };
    }
    // A name that cannot be a configuration key would address a different
    // configuration than the one that was asked for.
    if (!mcpServerNamesAreValid(input.mcpServers)) {
      return { ok: false, reason: "invalid_input" };
    }
    const executable = resolveOpenCodeExecutable(options);
    if (executable === undefined) return { ok: false, reason: "not_available" };
    let process: AgentProcess;
    try {
      process = await options.process.launch({
        executable,
        args: ["acp"],
        cwd: input.workspaceRoot,
        env: {},
      });
    } catch {
      return { ok: false, reason: "not_available" };
    }
    const client = createAcpClient(process);
    try {
      const initialized = await client.request("initialize", initializeParams);
      detectedVersion = providerVersion(initialized) ?? detectedVersion;
      let sessionId: string | undefined;
      if (input.resume !== undefined) {
        const previous = runs.get(input.resume.fromRunId);
        if (previous === undefined) {
          client.close();
          await process.stop();
          return { ok: false, reason: "unknown_run" };
        }
        const loaded = sessionResult(
          await client.request("session/load", {
            sessionId: previous.sessionId,
            cwd: input.workspaceRoot,
            mcpServers: acpMcpServers(input.mcpServers),
          }),
        );
        sessionId = loaded?.sessionId ?? previous.sessionId;
      } else {
        const created = sessionResult(
          await client.request("session/new", {
            cwd: input.workspaceRoot,
            mcpServers: acpMcpServers(input.mcpServers),
          }),
        );
        if (created === undefined) throw new Error("ACP session unavailable");
        sessionId = created.sessionId;
      }
      if (sessionId === undefined) throw new Error("ACP session unavailable");
      if (input.model !== undefined) {
        await client.request("session/set_config_option", {
          sessionId,
          configId: "model",
          value: input.model,
        });
      }
      issued += 1;
      const run: AgentRun = { runId: `opencode-run-${issued}` };
      const settled = deferred();
      const state: RunState = {
        run,
        client,
        process,
        sessionId,
        queue: createEventQueue(),
        browserActivity: createBrowserActivityTracker(),
        terminal: false,
        endedAs: undefined,
        settled: settled.promise,
        settle: settled.resolve,
      };
      runs.set(run.runId, state);
      state.queue.push(event(now, "session_started", "running"));
      void consume(state);
      void prompt(state, input.instructions);
      return { ok: true, value: run };
    } catch {
      client.close();
      await process.stop().catch(() => undefined);
      return { ok: false, reason: "invalid_input" };
    }
  };

  const send = async (input: {
    readonly run: AgentRun;
    readonly message: AgentMessage;
  }): Promise<AgentOutcome<void>> => {
    const state = runs.get(input.run.runId);
    if (state === undefined) return { ok: false, reason: "unknown_run" };
    if (state.terminal) return { ok: false, reason: "already_finished" };
    if (input.message.kind === "approval") return { ok: false, reason: "unsupported_capability" };
    try {
      await state.client.request("session/prompt", {
        sessionId: state.sessionId,
        prompt: [{ type: "text", text: input.message.text }],
      });
      return { ok: true, value: undefined };
    } catch {
      return { ok: false, reason: "invalid_input" };
    }
  };

  /**
   * Ask the provider to stop, and wait for it to say it did.
   *
   * `session/cancel` is a notification; the acknowledgement is the pending
   * `session/prompt` settling with `stopReason: "cancelled"`. The wait is
   * bounded: a provider that goes silent is terminated exactly as it was
   * before, and the caller is told the run was killed rather than cancelled.
   */
  const requestCancellation = async (state: RunState): Promise<boolean> => {
    const deadline = options.cancelTimeoutMs ?? CANCEL_ACK_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), deadline);
      timer.unref();
    });
    // The write itself is inside the deadline: a provider that stops reading
    // stdin must not hold the stop open forever.
    const acknowledged = (async (): Promise<boolean> => {
      try {
        await state.client.notify("session/cancel", { sessionId: state.sessionId });
      } catch {
        return false;
      }
      await state.settled;
      return state.endedAs === "cancelled";
    })();
    try {
      return await Promise.race([acknowledged, timedOut]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  const stop = async (input: {
    readonly run: AgentRun;
  }): Promise<AgentOutcome<AgentStopResult>> => {
    const state = runs.get(input.run.runId);
    if (state === undefined) return { ok: false, reason: "unknown_run" };
    if (state.terminal) return { ok: false, reason: "already_finished" };
    if (await requestCancellation(state)) {
      return { ok: true, value: { runId: state.run.runId, state: "cancelled", graceful: true } };
    }
    // The provider did not end the run itself: terminate it. A run that failed
    // while cancelling keeps the state it failed in — stop never relabels it.
    const endedAs = state.endedAs;
    finishAs(state, endedAs);
    const stopped = await state.process.stop().catch(() => undefined);
    state.client.close();
    if (stopped === undefined) {
      if (endedAs === undefined) state.queue.push(event(now, "session_error", "failed"));
      state.queue.close();
      return { ok: false, reason: "invalid_input" };
    }
    const finalState: AgentState = endedAs ?? "cancelled";
    if (endedAs === undefined) state.queue.push(event(now, "session_finished", "cancelled"));
    state.queue.close();
    return {
      ok: true,
      value: { runId: state.run.runId, state: finalState, graceful: false },
    };
  };

  return {
    providerId: "opencode",
    detect,
    capabilities,
    start,
    send,
    stop,
    events: (run) => {
      const state = runs.get(run.runId);
      if (state === undefined) throw new Error("unknown agent run");
      return state.queue.events;
    },
  };
};
